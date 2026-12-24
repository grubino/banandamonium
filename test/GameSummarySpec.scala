import model._
import org.specs2.mutable.Specification

class GameSummarySpec extends Specification {

  private def board(accounts: List[String] = Nil,
                    tokens: List[String] = Nil,
                    playerCount: Int = 2,
                    currentPlayer: Int = 0,
                    winnerId: Option[Int] = None,
                    layers: Vector[Vector[Place]] = LayerGenerator.generateLayers(2)): Board =
    Board(
      gameId = "summary-test",
      playerTokens = tokens,
      layers = layers,
      monkeyStarts = MonkeyStartGenerator.generateMonkeyStarts(playerCount, 7),
      maxStack = 2,
      diceCount = 2,
      currentPlayer = currentPlayer,
      turnIndex = 3,
      playerCount = playerCount,
      bananaCards = BananaCards.initial(Nil),
      winnerId = winnerId,
      createdAt = Some(1000L),
      updatedAt = Some(2000L),
      playerAccounts = accounts)

  "GameSummary" should {

    "describe an open game with available seats" in {
      val summary = GameSummary.fromBoard(
        board(accounts = List("alice"), playerCount = 3),
        Set("alice"))
      (summary.status must equalTo(GameSummary.Open)) and
        (summary.joinedPlayers must equalTo(1)) and
        (summary.openSeats must equalTo(2)) and
        (summary.yourSeat must beSome(0)) and
        (summary.yourTurn must beFalse) and
        (summary.players must equalTo(List(GamePlayer(0, "alice", isYou = true)))) and
        (summary.createdAt must beSome(1000L)) and
        (summary.updatedAt must beSome(2000L))
    }

    "describe an in-progress game and whose turn it is" in {
      val full = board(accounts = List("alice", "bob"), currentPlayer = 1)
      val forBob = GameSummary.fromBoard(full, Set("bob"))
      val forAlice = GameSummary.fromBoard(full, Set("alice"))
      (forBob.status must equalTo(GameSummary.InProgress)) and
        (forBob.yourTurn must beTrue) and
        (forBob.currentPlayerName must beSome("bob")) and
        (forAlice.yourTurn must beFalse) and
        (forAlice.currentPlayerName must beSome("bob"))
    }

    "treat an old full summit as finished even without a stored winnerId" in {
      val base = board(accounts = List("alice", "bob"), playerCount = 2)
      val summit = base.layers.last.head.addMonkeys(List(Monkey(0, 1), Monkey(0, 2)))
      val layers = base.layers.updated(base.layers.length - 1,
        base.layers.last.updated(0, summit))
      val summary = GameSummary.fromBoard(
        base.copy(layers = layers),
        Set("bob"))
      (summary.status must equalTo(GameSummary.Finished)) and
        (summary.winnerId must beSome(0)) and
        (summary.winnerName must beSome("alice")) and
        (summary.yourTurn must beFalse)
    }

    "resolve legacy token-only boards through the token name map" in {
      val summary = GameSummary.fromBoard(
        board(tokens = List("tok-a", "tok-b")),
        Set("bob"),
        Map("tok-a" -> "alice", "tok-b" -> "bob"))
      (summary.players.map(_.name) must equalTo(List("alice", "bob"))) and
        (summary.yourSeat must beSome(1)) and
        (summary.openSeats must equalTo(0))
    }

    "fall back to a placeholder for unknown participant tokens" in {
      val summary = GameSummary.fromBoard(
        board(tokens = List("tok-a", "tok-missing")),
        Set("alice"),
        Map("tok-a" -> "alice"))
      (summary.players.map(_.name) must equalTo(List("alice", "Unknown player"))) and
        (summary.openSeats must equalTo(0))
    }
  }
}
