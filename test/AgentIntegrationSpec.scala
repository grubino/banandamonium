import agent._
import auth.TokenAction
import controllers.Banandamonium
import model._
import model.JsonFormatters._
import play.api.Environment
import play.api.libs.json.{JsObject, JsValue, Json}
import play.api.mvc.Result
import play.api.test.{FakeRequest, Helpers, PlaySpecification}

import scala.concurrent.{Await, ExecutionContext, Future}
import scala.concurrent.duration._

class AgentIntegrationSpec extends PlaySpecification {
  implicit val ec: ExecutionContext = ExecutionContext.global

  class TestContext {
    val players = new InMemoryPlayerRepository
    val boards = new InMemoryBoardRepository
    val tokenAction = new TokenAction(players)
    val agentService = new AgentService(boards)
    val controller = new Banandamonium(Helpers.stubControllerComponents(), players, boards, tokenAction,
      agentService, Environment.simple())
  }

  private def awaitResult[T](future: Future[T]): T = Await.result(future, 10.seconds)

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

  private def authJson(method: String, path: String, token: String, body: JsValue) =
    FakeRequest(method, path).withHeaders("Authorization" -> token).withBody(body)

  private def awaitBoard(ctx: TestContext, gameId: String): Board =
    awaitResult(ctx.boards.currentBoard(gameId)).getOrElse(throw new IllegalStateException("board not found"))

  "the AI player agent API" should {

    "let only the creator add an AI seat and expose its badge without leaking ownership" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      val bob = loggedInToken(ctx, "bob")
      status(ctx.controller.createBoard("bot", 3, 2, 2)(boardRequest("/newBoard/bot", alice))) mustEqual CREATED
      status(ctx.controller.joinBoard("bot")(authRequest(POST, "/boards/bot/join", bob))) mustEqual OK

      status(ctx.controller.addAgentSeat("bot")(FakeRequest(POST, "/boards/bot/agents"))) mustEqual UNAUTHORIZED
      status(ctx.controller.addAgentSeat("bot")(authRequest(POST, "/boards/bot/agents", bob))) mustEqual FORBIDDEN
      val added = ctx.controller.addAgentSeat("bot")(authRequest(POST, "/boards/bot/agents", alice))
      status(added) mustEqual OK
      (contentAsJson(added) \ "playerId").as[Int] mustEqual 2
      (contentAsJson(added) \ "isAgent").as[Boolean] must beTrue
      status(ctx.controller.addAgentSeat("bot")(authRequest(POST, "/boards/bot/agents", alice))) mustEqual CONFLICT

      val board = awaitBoard(ctx, "bot")
      (board.agentSeats mustEqual List(2)) and
        (board.playerAccounts.length mustEqual 3) and
        (Board.isAgentAccount(board.playerAccounts(2)) must beTrue)
      val boards = ctx.controller.getBoards("bot")(authRequest(GET, "/boards/bot", alice))
      status(boards) mustEqual OK
      val states = contentAsJson(boards).as[List[JsObject]]
      (states.forall(o => (o \ "playerAccounts").toOption.isEmpty) must beTrue) and
        (states.forall(o => (o \ "playerTokens").toOption.isEmpty) must beTrue) and
        ((states.head \ "agentSeats").as[List[Int]] mustEqual List(2))

      val summaries = contentAsJson(ctx.controller.activeGames(authRequest(GET, "/games/active", bob)))
        .as[List[JsObject]]
      val players = (summaries.head \ "players").as[List[JsObject]]
      (players(2) \ "name").as[String] mustEqual "Banana Bot"
      ((players(2) \ "isAgent").as[Boolean] must beTrue)

      status(register(ctx, "__agent__:spoof", "secret")) mustEqual BAD_REQUEST
    }

    "auto-play an agent seat turn and pass play back to the human" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      status(ctx.controller.createBoard("turn", 2, 2, 2)(boardRequest("/newBoard/turn", alice))) mustEqual CREATED
      status(ctx.controller.addAgentSeat("turn")(authRequest(POST, "/boards/turn/agents", alice))) mustEqual OK
      val start = awaitBoard(ctx, "turn")
      awaitResult(ctx.boards.insertBoard(start.copy(currentPlayer = 1).withNextState))

      val run = awaitResult(ctx.agentService.runDue("turn", Some(List(3, 4)), AgentConfig.fast))
      val after = awaitBoard(ctx, "turn")
      (run.played must beTrue) and
        (run.turns mustEqual 1) and
        (after.currentPlayer mustEqual 0) and
        (after.turnIndex mustEqual 1) and
        (after.stateIndex must beGreaterThan(start.stateIndex))
    }

    "do nothing when it is not an agent seat's turn" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      status(ctx.controller.createBoard("human", 2, 2, 2)(boardRequest("/newBoard/human", alice))) mustEqual CREATED
      status(ctx.controller.addAgentSeat("human")(authRequest(POST, "/boards/human/agents", alice))) mustEqual OK
      val before = awaitBoard(ctx, "human")
      val run = awaitResult(ctx.agentService.runDue("human", Some(List(2, 3)), AgentConfig.fast))
      (run.played must beFalse) and
        (awaitBoard(ctx, "human").stateIndex mustEqual before.stateIndex)
    }

    "block human actions while the agent owns a seat and let the seat owner take back control" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      val bob = loggedInToken(ctx, "bob")
      status(ctx.controller.createBoard("owned", 2, 2, 2)(boardRequest("/newBoard/owned", alice))) mustEqual CREATED
      status(ctx.controller.joinBoard("owned")(authRequest(POST, "/boards/owned/join", bob))) mustEqual OK
      awaitResult(ctx.boards.setAgentSeats("owned", List(0)))
      status(ctx.controller.roll("owned", 0)(authRequest(GET, "/roll/owned/0", alice))) mustEqual CONFLICT

      status(ctx.controller.toggleAgentSeat("owned", 0)(
        authJson(POST, "/boards/owned/agents/0", bob, Json.obj("enabled" -> false)))) mustEqual FORBIDDEN
      val takenBack = ctx.controller.toggleAgentSeat("owned", 0)(
        authJson(POST, "/boards/owned/agents/0", alice, Json.obj("enabled" -> false)))
      status(takenBack) mustEqual OK
      (contentAsJson(takenBack) \ "enabled").as[Boolean] must beFalse
      status(ctx.controller.roll("owned", 0)(authRequest(GET, "/roll/owned/0", alice))) mustEqual CREATED
    }

    "let a seat owner toggle an agent takeover without affecting another player's seat" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      val bob = loggedInToken(ctx, "bob")
      status(ctx.controller.createBoard("toggle", 2, 2, 2)(boardRequest("/newBoard/toggle", alice))) mustEqual CREATED
      status(ctx.controller.joinBoard("toggle")(authRequest(POST, "/boards/toggle/join", bob))) mustEqual OK

      val enabled = ctx.controller.toggleAgentSeat("toggle", 1)(
        authJson(POST, "/boards/toggle/agents/1", bob, Json.obj("enabled" -> true)))
      status(enabled) mustEqual OK
      (contentAsJson(enabled) \ "agentSeats").as[List[Int]] mustEqual List(1)
      val disabled = ctx.controller.toggleAgentSeat("toggle", 1)(
        authJson(POST, "/boards/toggle/agents/1", bob, Json.obj("enabled" -> false)))
      status(disabled) mustEqual OK
      (contentAsJson(disabled) \ "agentSeats").as[List[Int]] mustEqual Nil
    }

    "let a human use one-shot assistance and clean up the temporary agent flag" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      status(ctx.controller.createBoard("assist", 2, 2, 2)(boardRequest("/newBoard/assist", alice))) mustEqual CREATED
      val before = awaitBoard(ctx, "assist")
      val assisted = ctx.controller.assistTurn("assist")(authRequest(POST, "/boards/agent/assist", alice))
      status(assisted) mustEqual OK
      (contentAsJson(assisted) \ "played").as[Boolean] must beTrue
      val after = awaitBoard(ctx, "assist")
      (after.stateIndex must beGreaterThan(before.stateIndex)) and
        (after.agentSeats mustEqual Nil)
    }

    "authenticate the agent step endpoint and reject non-participants" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      val carol = loggedInToken(ctx, "carol")
      status(ctx.controller.createBoard("step", 2, 2, 2)(boardRequest("/newBoard/step", alice))) mustEqual CREATED
      status(ctx.controller.addAgentSeat("step")(authRequest(POST, "/boards/step/agents", alice))) mustEqual OK
      val current = awaitBoard(ctx, "step")
      awaitResult(ctx.boards.insertBoard(current.copy(currentPlayer = 1).withNextState))

      status(ctx.controller.agentStep("step")(FakeRequest(POST, "/boards/step/agent/step"))) mustEqual UNAUTHORIZED
      status(ctx.controller.agentStep("step")(
        authRequest(POST, "/boards/step/agent/step", carol))) mustEqual FORBIDDEN
      val stepped = ctx.controller.agentStep("step")(
        authRequest(POST, "/boards/step/agent/step", alice))
      status(stepped) mustEqual OK
      (contentAsJson(stepped) \ "played").as[Boolean] must beTrue
      (awaitBoard(ctx, "step").currentPlayer mustEqual 0)
    }

    "refuse to disable an AI-owned seat" in {
      val ctx = new TestContext
      val alice = loggedInToken(ctx, "alice")
      status(ctx.controller.createBoard("botlock", 2, 2, 2)(boardRequest("/newBoard/botlock", alice))) mustEqual CREATED
      status(ctx.controller.addAgentSeat("botlock")(authRequest(POST, "/boards/botlock/agents", alice))) mustEqual OK
      val attempted = ctx.controller.toggleAgentSeat("botlock", 1)(
        authJson(POST, "/boards/botlock/agents/1", alice, Json.obj("enabled" -> false)))
      status(attempted) mustEqual BAD_REQUEST
    }
  }
}
