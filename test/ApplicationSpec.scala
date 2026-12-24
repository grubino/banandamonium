import auth.TokenAction
import controllers.Banandamonium
import model._
import model.JsonFormatters._
import play.api.{Application, Environment}
import play.api.inject.guice.GuiceApplicationBuilder
import play.api.libs.json.{JsObject, Json}
import play.api.mvc.Result
import play.api.test.{FakeRequest, Helpers, PlaySpecification}

import scala.concurrent.{Await, ExecutionContext, Future}
import scala.concurrent.duration._

class ApplicationSpec extends PlaySpecification {

  implicit val ec: ExecutionContext = ExecutionContext.global

  class TestContext {
    val players = new InMemoryPlayerRepository
    val boards = new InMemoryBoardRepository
    val tokenAction = new TokenAction(players)
    val controller = new Banandamonium(Helpers.stubControllerComponents(), players, boards, tokenAction, Environment.simple())
  }

  private def awaitResult[T](future: Future[T]): T = Await.result(future, 5.seconds)

  private def register(ctx: TestContext, name: String, password: String): Future[Result] =
    ctx.controller.createUser(
      FakeRequest(POST, "/users").withBody(Json.obj("name" -> name, "password" -> password)))

  private def login(ctx: TestContext, name: String, password: String): Future[Result] =
    ctx.controller.authenticate(
      FakeRequest(POST, "/users/login").withBody(Json.obj("userName" -> name, "password" -> password)))

  private def loggedInToken(ctx: TestContext, name: String = "alice", password: String = "secret"): String = {
    val created = register(ctx, name, password)
    val loggedIn = created.flatMap(_ => login(ctx, name, password))
    (contentAsJson(loggedIn) \ "token").as[String]
  }

  private def boardRequest(path: String, token: String) =
    FakeRequest(GET, path).withHeaders("Authorization" -> token)

  private def authRequest(method: String, path: String, token: String) =
    FakeRequest(method, path).withHeaders("Authorization" -> token)

  private def awaitBoard(ctx: TestContext, gameId: String): Board =
    awaitResult(ctx.boards.currentBoard(gameId))
      .getOrElse(throw new IllegalStateException("board not found"))

  "Banandamonium controller" should {

    "create users and reject duplicate names" in {
      val ctx = new TestContext
      status(register(ctx, "alice", "secret")) mustEqual OK
      status(register(ctx, "alice", "other")) mustEqual CONFLICT
      contentAsJson(register(ctx, "bob", "pw")) mustEqual Json.obj("name" -> "bob")
    }

    "authenticate with bcrypt-hashed passwords" in {
      val ctx = new TestContext
      status(register(ctx, "alice", "secret")) mustEqual OK
      val ok = login(ctx, "alice", "secret")
      status(ok) mustEqual OK
      (contentAsJson(ok) \ "token").as[String].length must beGreaterThan(0)
      status(login(ctx, "alice", "wrong")) mustEqual UNAUTHORIZED
      status(login(ctx, "nobody", "secret")) mustEqual NOT_FOUND
    }

    "require a token to create a board and record the creator as a participant" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      val created = ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))
      status(created) mustEqual CREATED
      (contentAsJson(created) \ "playerTokens").as[List[String]] mustEqual List(token)
      val anonymous = ctx.controller.createBoard("demo2", 2, 2, 2)(FakeRequest(GET, "/newBoard/demo2"))
      status(anonymous) mustEqual UNAUTHORIZED
    }

    "assign seats when players join a board" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice", "secret")
      val bob = loggedInToken(ctx, "bob", "secret")
      val carol = loggedInToken(ctx, "carol", "secret")
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", alice))) mustEqual CREATED
      val joined = ctx.controller.joinBoard("demo")(
        FakeRequest(POST, "/boards/demo/join").withHeaders("Authorization" -> bob))
      status(joined) mustEqual OK
      (contentAsJson(joined) \ "playerId").as[Int] mustEqual 1
      val again = ctx.controller.joinBoard("demo")(
        FakeRequest(POST, "/boards/demo/join").withHeaders("Authorization" -> bob))
      (contentAsJson(again) \ "playerId").as[Int] mustEqual 1
      val full = ctx.controller.joinBoard("demo")(
        FakeRequest(POST, "/boards/demo/join").withHeaders("Authorization" -> carol))
      status(full) mustEqual CONFLICT
    }

    "return the boards a token participates in" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", alice))) mustEqual CREATED
      val boards = ctx.controller.getTokenBoards(boardRequest("/boards", alice))
      status(boards) mustEqual OK
      contentAsJson(boards).as[List[JsObject]].map(o => (o \ "gameId").as[String]) mustEqual List("demo")
    }

    "roll dice for the current player only" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      val rolled = ctx.controller.roll("demo", 0)(FakeRequest(GET, "/roll/demo/0"))
      status(rolled) mustEqual CREATED
      (contentAsJson(rolled) \ "diceRolls").as[List[Int]] must haveSize(2)
      status(ctx.controller.roll("demo", 1)(FakeRequest(GET, "/roll/demo/1"))) mustEqual BAD_REQUEST
    }

    "compute legal moves for the current roll" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      status(ctx.controller.getMoves("demo", 0)(FakeRequest(GET, "/moves/demo/0"))) mustEqual BAD_REQUEST
      awaitResult(ctx.boards.insertRolls(DiceRolls("demo", 0, List(3, 4))))
      val moves = ctx.controller.getMoves("demo", 0)(FakeRequest(GET, "/moves/demo/0"))
      status(moves) mustEqual OK
      val json = contentAsJson(moves)
      (json \ "dice").as[List[Int]] mustEqual List(3, 4)
      (json \ "kind").as[String] mustEqual "normal"
      (json \ "partial").as[Boolean] mustEqual false
      (json \ "stuck").as[Boolean] mustEqual false
      (json \ "options").as[List[JsObject]] must haveSize(3)
      status(ctx.controller.getMoves("demo", 1)(FakeRequest(GET, "/moves/demo/1"))) mustEqual BAD_REQUEST
      status(ctx.controller.getMoves("missing", 0)(FakeRequest(GET, "/moves/missing/0"))) mustEqual NOT_FOUND
    }

    "apply a move, store the turn and advance the board" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      awaitResult(ctx.boards.insertRolls(DiceRolls("demo", 0, List(1, 1))))
      val turn = Turn("demo", 0, List(Move(0, None, None, 1, List(1, 1))), List(), None)
      val moved = ctx.controller.move("demo", 0)(
        FakeRequest(POST, "/move/demo/0").withBody(Json.toJson(turn)))
      status(moved) mustEqual OK
      val board = awaitBoard(ctx, "demo")
      board.turnIndex mustEqual 1
      board.currentPlayer mustEqual 1
      board.monkeyStarts.head must haveSize(6)
      ctx.boards.turns must haveSize(1)
    }

    "create a board with the starter banana deck and empty hands" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      val board = awaitBoard(ctx, "demo")
      board.bananaCards.deck.map(_.id).sorted mustEqual BananaDeck.cards.map(_.id).sorted
      board.bananaCards.active must beEmpty
      board.bananaCards.discard must beEmpty
      board.pendingBananaAwards must beEmpty
      board.awaitingEndTurn must beFalse
    }

    "play a card during a turn without ending the turn or consuming the roll" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      val initial = awaitBoard(ctx, "demo")
      val card = BananaCard(999, "Lucky Banana", "Roll again after this turn.", "roll again",
        owner = Some(0))
      val withCard = initial.copy(bananaCards = initial.bananaCards.copy(active = List(card))).withNextState
      awaitResult(ctx.boards.insertBoard(withCard))
      status(ctx.controller.playCard("demo", 0)(
        FakeRequest(POST, "/card/demo/0").withBody(Json.obj("cardId" -> 999, "targets" -> Json.arr())))) mustEqual OK
      val afterCard = awaitBoard(ctx, "demo")
      (afterCard.currentPlayer mustEqual 0) and
        (afterCard.turnIndex mustEqual 0) and
        (afterCard.extraRoll must beTrue) and
        (afterCard.bananaCards.hand(0) must beEmpty) and
        (afterCard.bananaCards.discard.map(_.id) mustEqual List(999)) and
        (afterCard.stateIndex must beGreaterThan(withCard.stateIndex))
      status(ctx.controller.playCard("demo", 1)(
        FakeRequest(POST, "/card/demo/1").withBody(Json.obj("cardId" -> 999, "targets" -> Json.arr())))) mustEqual BAD_REQUEST
      status(ctx.controller.playCard("demo", 0)(
        FakeRequest(POST, "/card/demo/0").withBody(Json.obj("cardId" -> 999, "targets" -> Json.arr())))) mustEqual BAD_REQUEST
    }

    "pause after moves when the player still holds cards and end the turn on request" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      val initial = awaitBoard(ctx, "demo")
      val held = BananaCard(998, "Held", "Held.", "roll again", owner = Some(0))
      val pausedStart = initial.copy(bananaCards = initial.bananaCards.copy(active = List(held))).withNextState
      awaitResult(ctx.boards.insertBoard(pausedStart))
      awaitResult(ctx.boards.insertRolls(DiceRolls("demo", 0, List(1))))
      val turn = Turn("demo", 0, List(Move(0, None, None, 1, List(1))), List(), None)
      status(ctx.controller.move("demo", 0)(
        FakeRequest(POST, "/move/demo/0").withBody(Json.toJson(turn)))) mustEqual OK
      val paused = awaitBoard(ctx, "demo")
      (paused.awaitingEndTurn must beTrue) and
        (paused.currentPlayer mustEqual 0) and
        (paused.turnIndex mustEqual 0) and
        (paused.bananaCards.hand(0) must haveLength(1))
      status(ctx.controller.roll("demo", 0)(FakeRequest(GET, "/roll/demo/0"))) mustEqual BAD_REQUEST
      status(ctx.controller.getMoves("demo", 0)(FakeRequest(GET, "/moves/demo/0"))) mustEqual BAD_REQUEST
      status(ctx.controller.endTurn("demo", 1)(FakeRequest(POST, "/endTurn/demo/1"))) mustEqual BAD_REQUEST
      status(ctx.controller.endTurn("demo", 0)(FakeRequest(POST, "/endTurn/demo/0"))) mustEqual OK
      val ended = awaitBoard(ctx, "demo")
      (ended.awaitingEndTurn must beFalse) and
        (ended.currentPlayer mustEqual 1) and
        (ended.turnIndex mustEqual 1) and
        (ended.bananaCards.hand(0) must haveLength(1))
    }

    "automatically finish a paused turn when its last card is played" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      val initial = awaitBoard(ctx, "demo")
      val held = BananaCard(997, "Last Card", "Last.", "roll again", owner = Some(0))
      awaitResult(ctx.boards.insertBoard(
        initial.copy(bananaCards = initial.bananaCards.copy(active = List(held))).withNextState))
      awaitResult(ctx.boards.insertRolls(DiceRolls("demo", 0, List(1))))
      val turn = Turn("demo", 0, List(Move(0, None, None, 1, List(1))), List(), None)
      status(ctx.controller.move("demo", 0)(
        FakeRequest(POST, "/move/demo/0").withBody(Json.toJson(turn)))) mustEqual OK
      awaitBoard(ctx, "demo").awaitingEndTurn must beTrue
      status(ctx.controller.playCard("demo", 0)(
        FakeRequest(POST, "/card/demo/0").withBody(Json.obj("cardId" -> 997, "targets" -> Json.arr())))) mustEqual OK
      val ended = awaitBoard(ctx, "demo")
      (ended.awaitingEndTurn must beFalse) and
        (ended.turnIndex mustEqual 1) and
        (ended.currentPlayer mustEqual 0) and
        (ended.extraRoll must beFalse) and
        (ended.bananaCards.discard.map(_.id) mustEqual List(997))
    }

    "award a banana card through the move endpoint when a piece lands on a banana space" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      val initial = awaitBoard(ctx, "demo")
      // For 2 players the first banana space is (0,5); place a piece at (0,4).
      val layers = initial.layers.updated(0, initial.layers(0).updated(4,
        initial.layers(0)(4).addMonkeys(List(Monkey(0, 10)))))
      val prepared = initial.copy(
        layers = layers,
        monkeyStarts = initial.monkeyStarts.map(_.filterNot(_.monkeyId == 10)),
        bananaCards = BananaCards.initial(List(
          BananaCard(501, "Award", "Award.", "roll again"),
          BananaCard(502, "Award 2", "Award.", "roll again")))).withNextState
      awaitResult(ctx.boards.insertBoard(prepared))
      awaitResult(ctx.boards.insertRolls(DiceRolls("demo", 0, List(1))))
      val turn = Turn("demo", 0, List(Move(0, Some(0), Some(4), 1, List(1))), List(), None)
      status(ctx.controller.move("demo", 0)(
        FakeRequest(POST, "/move/demo/0").withBody(Json.toJson(turn)))) mustEqual OK
      val board = awaitBoard(ctx, "demo")
      // The card enters the hand immediately, so the turn holds in the
      // post-move window for the player to use it.
      (board.layers(0)(5).monkeys.map(_.monkeyId) mustEqual List(10)) and
        (board.bananaCards.hand(0).map(_.id) mustEqual List(501)) and
        (board.awaitingEndTurn must beTrue) and
        (board.currentPlayer mustEqual 0) and
        (board.turnIndex mustEqual 0)
      // The awarded card is playable on the very same turn.
      status(ctx.controller.playCard("demo", 0)(
        FakeRequest(POST, "/card/demo/0").withBody(Json.obj("cardId" -> 501, "targets" -> Json.arr())))) mustEqual OK
      val ended = awaitBoard(ctx, "demo")
      (ended.awaitingEndTurn must beFalse) and
        (ended.currentPlayer mustEqual 0) and
        (ended.turnIndex mustEqual 1) and
        (ended.bananaCards.hand(0) must beEmpty) and
        (ended.bananaCards.discard.map(_.id) mustEqual List(501))
    }

    "offer partial moves and award a banana card when the full roll cannot be used" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      val initial = awaitBoard(ctx, "demo")
      val player0Monkey = initial.monkeyStarts(0).head
      val blockers = initial.monkeyStarts(1).take(2)
      // Player 0 has one monkey at (0,6), and (1,5) is blocked. On [2,5]:
      // sum-7 is blocked, while moving by 2 to (1,0) or by 5 to (1,3) works.
      val layers = initial.layers
        .updated(0, initial.layers(0).updated(6,
          initial.layers(0)(6).addMonkeys(List(player0Monkey))))
        .updated(1, initial.layers(1).updated(5,
          initial.layers(1)(5).addMonkeys(blockers)))
      val prepared = initial.copy(
        layers = layers,
        monkeyStarts = List(Nil, initial.monkeyStarts(1).drop(2)),
        bananaCards = BananaCards.initial(List(
          BananaCard(501, "Partial", "Partial.", "roll again"),
          BananaCard(502, "Partial 2", "Partial.", "roll again")))).withNextState
      awaitResult(ctx.boards.insertBoard(prepared))
      awaitResult(ctx.boards.insertRolls(DiceRolls("demo", 0, List(2, 5))))

      val movesResponse = ctx.controller.getMoves("demo", 0)(FakeRequest(GET, "/moves/demo/0"))
      status(movesResponse) mustEqual OK
      val movesJson = contentAsJson(movesResponse)
      ((movesJson \ "partial").as[Boolean] mustEqual true) and
        ((movesJson \ "stuck").as[Boolean] mustEqual false) and
        ((movesJson \ "advanceAll").as[Boolean] mustEqual false) and
        ((movesJson \ "options").as[List[JsObject]] must haveSize(2))
      // A stuck claim is rejected while partial moves are available.
      status(ctx.controller.claimStuck("demo", 0)(FakeRequest(POST, "/stuck/demo/0"))) mustEqual BAD_REQUEST

      val turn = Turn("demo", 0, List(Move(0, Some(0), Some(6), 1, List(2))), List(), None)
      status(ctx.controller.move("demo", 0)(
        FakeRequest(POST, "/move/demo/0").withBody(Json.toJson(turn)))) mustEqual OK
      val board = awaitBoard(ctx, "demo")
      (board.layers(1)(0).monkeys.map(_.monkeyId) mustEqual List(player0Monkey.monkeyId)) and
        (board.bananaCards.hand(0).map(_.id) mustEqual List(501)) and
        (board.awaitingEndTurn must beTrue) and
        (board.currentPlayer mustEqual 0) and
        (board.turnIndex mustEqual 0)
    }

    "declare and lock a summit winner through the move endpoint" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      val initial = awaitBoard(ctx, "demo")
      val own = initial.monkeyStarts(0).take(2)
      val ownIds = own.map(_.monkeyId).toSet
      // Two-player layer 4 has capacity 2; its last place (4,1) steps onto the summit.
      val layers = initial.layers
        .updated(5, initial.layers(5).updated(0,
          initial.layers(5)(0).addMonkeys(List(own.head))))
        .updated(4, initial.layers(4).updated(1,
          initial.layers(4)(1).addMonkeys(List(own(1)))))
      val prepared = initial.copy(
        layers = layers,
        monkeyStarts = initial.monkeyStarts.map(ms => ms.filterNot(m => ownIds.contains(m.monkeyId))))
        .withNextState
      awaitResult(ctx.boards.insertBoard(prepared))
      awaitResult(ctx.boards.insertRolls(DiceRolls("demo", 0, List(1))))
      val turn = Turn("demo", 0, List(Move(0, Some(4), Some(1), 1, List(1))), List(), None)
      status(ctx.controller.move("demo", 0)(
        FakeRequest(POST, "/move/demo/0").withBody(Json.toJson(turn)))) mustEqual OK
      val won = awaitBoard(ctx, "demo")
      (won.winnerId must beSome(0)) and
        (won.layers(5)(0).monkeys.map(_.playerId) mustEqual List(0, 0)) and
        (won.currentPlayer mustEqual 0) and
        (won.turnIndex mustEqual 0) and
        (won.awaitingEndTurn must beFalse) and
        (status(ctx.controller.roll("demo", 0)(FakeRequest(GET, "/roll/demo/0"))) mustEqual BAD_REQUEST) and
        (status(ctx.controller.getMoves("demo", 0)(FakeRequest(GET, "/moves/demo/0"))) mustEqual BAD_REQUEST) and
        (status(ctx.controller.playCard("demo", 0)(
          FakeRequest(POST, "/card/demo/0").withBody(Json.obj("cardId" -> 1, "targets" -> Json.arr())))) mustEqual BAD_REQUEST) and
        (status(ctx.controller.endTurn("demo", 0)(FakeRequest(POST, "/endTurn/demo/0"))) mustEqual BAD_REQUEST)
    }

    "award a banana card through the stuck endpoint when no legal move exists" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx)
      status(ctx.controller.createBoard("demo", 2, 2, 2)(boardRequest("/newBoard/demo", token))) mustEqual CREATED
      val initial = awaitBoard(ctx, "demo")
      val player0Monkey = initial.monkeyStarts(0).head
      val blockers = initial.monkeyStarts(1).take(6)
      // Player 0 has one monkey at (0,6); on [3,4] the sum target (1,5) and
      // both single-die targets (1,1) and (1,2) are blocked.
      var layers = initial.layers
        .updated(0, initial.layers(0).updated(6,
          initial.layers(0)(6).addMonkeys(List(player0Monkey))))
      for ((place, blockPair) <- List((1, blockers.slice(0, 2)), (2, blockers.slice(2, 4)), (5, blockers.slice(4, 6)))) {
        layers = layers.updated(1, layers(1).updated(place,
          layers(1)(place).addMonkeys(blockPair)))
      }
      val prepared = initial.copy(
        layers = layers,
        monkeyStarts = List(Nil, initial.monkeyStarts(1).drop(6)),
        bananaCards = BananaCards.initial(List(
          BananaCard(501, "Stuck", "Stuck.", "roll again"),
          BananaCard(502, "Stuck 2", "Stuck.", "roll again")))).withNextState
      awaitResult(ctx.boards.insertBoard(prepared))
      awaitResult(ctx.boards.insertRolls(DiceRolls("demo", 0, List(3, 4))))

      val movesResponse = ctx.controller.getMoves("demo", 0)(FakeRequest(GET, "/moves/demo/0"))
      status(movesResponse) mustEqual OK
      val movesJson = contentAsJson(movesResponse)
      ((movesJson \ "stuck").as[Boolean] mustEqual true) and
        ((movesJson \ "partial").as[Boolean] mustEqual false) and
        ((movesJson \ "advanceAll").as[Boolean] mustEqual false) and
        ((movesJson \ "options").as[List[JsObject]] must beEmpty)
      status(ctx.controller.claimStuck("demo", 1)(FakeRequest(POST, "/stuck/demo/1"))) mustEqual BAD_REQUEST

      val claimed = ctx.controller.claimStuck("demo", 0)(FakeRequest(POST, "/stuck/demo/0"))
      status(claimed) mustEqual OK
      val board = awaitBoard(ctx, "demo")
      (board.bananaCards.hand(0).map(_.id) mustEqual List(501)) and
        (board.awaitingEndTurn must beTrue) and
        (board.currentPlayer mustEqual 0) and
        (board.turnIndex mustEqual 0)
      // A second claim cannot double-award the card.
      status(ctx.controller.claimStuck("demo", 0)(FakeRequest(POST, "/stuck/demo/0"))) mustEqual BAD_REQUEST
      val stillPaused = awaitBoard(ctx, "demo")
      (stillPaused.bananaCards.hand(0).map(_.id) mustEqual List(501)) and
        (stillPaused.turnIndex mustEqual 0) and
        (status(ctx.controller.endTurn("demo", 0)(FakeRequest(POST, "/endTurn/demo/0"))) mustEqual OK) and
        (awaitBoard(ctx, "demo").turnIndex mustEqual 1)
    }

    "identify the signed-in player and require a token for /users/me" in {
      val ctx = new TestContext
      val token = loggedInToken(ctx, "alice")
      status(ctx.controller.me(FakeRequest(GET, "/users/me"))) mustEqual UNAUTHORIZED
      val me = ctx.controller.me(authRequest(GET, "/users/me", token))
      status(me) mustEqual OK
      contentAsJson(me) mustEqual Json.obj("name" -> "alice")
    }

    "list latest active games and finished history without exposing tokens" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      val bob = loggedInToken(ctx, "bob")

      status(ctx.controller.createBoard("sprint", 2, 2, 2)(boardRequest("/newBoard/sprint", alice))) mustEqual CREATED
      status(ctx.controller.joinBoard("sprint")(authRequest(POST, "/boards/sprint/join", bob))) mustEqual OK
      val sprint = awaitBoard(ctx, "sprint")
      awaitResult(ctx.boards.insertBoard(sprint.copy(
        stateIndex = sprint.stateIndex + 1,
        turnIndex = 7,
        currentPlayer = 1,
        updatedAt = Some(System.currentTimeMillis() + 1000))))

      status(ctx.controller.createBoard("finished", 2, 2, 2)(boardRequest("/newBoard/finished", alice))) mustEqual CREATED
      status(ctx.controller.joinBoard("finished")(authRequest(POST, "/boards/finished/join", bob))) mustEqual OK
      val finished = awaitBoard(ctx, "finished")
      awaitResult(ctx.boards.insertBoard(finished.copy(
        stateIndex = finished.stateIndex + 1,
        winnerId = Some(0),
        updatedAt = Some(System.currentTimeMillis() + 2000))))

      val activeResponse = ctx.controller.activeGames(authRequest(GET, "/games/active", alice))
      status(activeResponse) mustEqual OK
      val active = contentAsJson(activeResponse).as[List[JsObject]]
      (active.map(o => (o \ "gameId").as[String]) mustEqual List("sprint")) and
        ((active.head \ "status").as[String] mustEqual "in_progress") and
        ((active.head \ "joinedPlayers").as[Int] mustEqual 2) and
        ((active.head \ "yourSeat").as[Int] mustEqual 0) and
        ((active.head \ "currentPlayerName").as[String] mustEqual "bob") and
        ((active.head \ "turnIndex").as[Int] mustEqual 7) and
        ((active.head \ "players").as[List[JsObject]].map(o => (o \ "name").as[String]) mustEqual List("alice", "bob")) and
        ((active.head \ "playerTokens").toOption must beNone)

      val historyResponse = ctx.controller.gameHistory(authRequest(GET, "/games/history", bob))
      status(historyResponse) mustEqual OK
      val history = contentAsJson(historyResponse).as[List[JsObject]]
      (history.map(o => (o \ "gameId").as[String]) mustEqual List("finished")) and
        ((history.head \ "status").as[String] mustEqual "finished") and
        ((history.head \ "winnerId").as[Int] mustEqual 0) and
        ((history.head \ "winnerName").as[String] mustEqual "alice") and
        ((history.head \ "yourSeat").as[Int] mustEqual 1) and
        ((history.head \ "playerTokens").toOption must beNone)
    }

    "search open games by id or player name and exclude own or finished games" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      val bob = loggedInToken(ctx, "bob")
      val carol = loggedInToken(ctx, "carol")

      status(ctx.controller.createBoard("open-game", 3, 2, 2)(boardRequest("/newBoard/open-game", alice))) mustEqual CREATED
      status(ctx.controller.createBoard("full-game", 2, 2, 2)(boardRequest("/newBoard/full-game", alice))) mustEqual CREATED
      status(ctx.controller.joinBoard("full-game")(authRequest(POST, "/boards/full-game/join", bob))) mustEqual OK
      status(ctx.controller.createBoard("done-game", 2, 2, 2)(boardRequest("/newBoard/done-game", alice))) mustEqual CREATED
      status(ctx.controller.joinBoard("done-game")(authRequest(POST, "/boards/done-game/join", bob))) mustEqual OK
      val done = awaitBoard(ctx, "done-game")
      awaitResult(ctx.boards.insertBoard(done.copy(stateIndex = done.stateIndex + 1, winnerId = Some(0))))
      status(ctx.controller.createBoard("open-game", 2, 2, 2)(boardRequest("/newBoard/open-game", alice))) mustEqual CONFLICT
      status(ctx.controller.createBoard("carol-open", 3, 2, 2)(boardRequest("/newBoard/carol-open", carol))) mustEqual CREATED

      def search(token: String, query: String): List[JsObject] = {
        val response = ctx.controller.searchGames(query)(authRequest(GET, s"/games/search?q=$query", token))
        status(response) mustEqual OK
        contentAsJson(response).as[List[JsObject]]
      }

      (search(bob, "").map(o => (o \ "gameId").as[String]).toSet mustEqual Set("open-game", "carol-open")) and
        (search(bob, "OPEN").map(o => (o \ "gameId").as[String]).toSet mustEqual Set("open-game", "carol-open")) and
        (search(bob, "open-game").map(o => (o \ "gameId").as[String]) mustEqual List("open-game")) and
        (search(bob, "alice").map(o => (o \ "gameId").as[String]) mustEqual List("open-game")) and
        (search(bob, "carol").map(o => (o \ "gameId").as[String]) mustEqual List("carol-open")) and
        (search(bob, "missing").map(o => (o \ "gameId").as[String]) mustEqual Nil) and
        (search(alice, "").map(o => (o \ "gameId").as[String]) mustEqual List("carol-open")) and
        (search(bob, "").forall(o => (o \ "playerTokens").toOption.isEmpty) must beTrue)
    }

    "reject joining finished games and keep a returning player in their existing seat" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      val bob = loggedInToken(ctx, "bob")

      status(ctx.controller.createBoard("over", 2, 2, 2)(boardRequest("/newBoard/over", alice))) mustEqual CREATED
      val over = awaitBoard(ctx, "over")
      awaitResult(ctx.boards.insertBoard(over.copy(
        stateIndex = over.stateIndex + 1,
        winnerId = Some(0))))
      val joinedFinished = ctx.controller.joinBoard("over")(authRequest(POST, "/boards/over/join", bob))
      status(joinedFinished) mustEqual CONFLICT
      (contentAsJson(joinedFinished) \ "error").as[String] mustEqual "game is already finished"
      (awaitBoard(ctx, "over").playerTokens mustEqual List(alice))

      status(ctx.controller.createBoard("seat-test", 2, 2, 2)(boardRequest("/newBoard/seat-test", alice))) mustEqual CREATED
      val secondAliceToken = loggedInToken(ctx, "alice", "secret")
      val repeatedJoin = ctx.controller.joinBoard("seat-test")(
        authRequest(POST, "/boards/seat-test/join", secondAliceToken))
      status(repeatedJoin) mustEqual OK
      (contentAsJson(repeatedJoin) \ "playerId").as[Int] mustEqual 0
      (awaitBoard(ctx, "seat-test").playerTokens mustEqual List(alice))
    }
  }

  "the application" should {
    "pass the health check and return 404 for unknown routes" in {
      val app: Application = new GuiceApplicationBuilder().build()
      running(app) {
        val health = route(app, FakeRequest(GET, "/healthcheck")).get
        status(health) mustEqual OK
        contentAsString(health) mustEqual "SUCCESS"
        status(route(app, FakeRequest(GET, "/not-a-route")).get) mustEqual NOT_FOUND
      }
    }
  }
}
