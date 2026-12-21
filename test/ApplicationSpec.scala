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
