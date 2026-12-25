package repositories

import javax.inject.{Inject, Singleton}
import model.{Board, DiceRolls, Turn}
import org.bson.BsonDocument
import org.mongodb.scala._
import org.mongodb.scala.bson.conversions.Bson
import org.mongodb.scala.model.Aggregates
import org.mongodb.scala.model.BsonField
import org.mongodb.scala.model.Filters.{and, equal, in, or}
import org.mongodb.scala.model.Sorts.{ascending, descending, orderBy}
import org.mongodb.scala.model.Updates.{addToSet, combine, set}

import scala.concurrent.{ExecutionContext, Future}

trait BoardRepository {
  def currentBoard(gameId: String): Future[Option[Board]]

  def boardAtTurn(gameId: String, turnIndex: Int): Future[Option[Board]]

  def allBoards(gameId: String): Future[List[Board]]

  def insertBoard(board: Board): Future[Unit]

  /** Boards where any of the given player tokens participates (legacy). */
  def boardsForTokens(tokens: List[String]): Future[List[Board]]

  /** Boards where the account (or a legacy seat token) participates. */
  def boardsForAccounts(accountId: String, legacyTokens: List[String]): Future[List[Board]]

  /** Latest stored state for each game the given player tokens participate in (legacy). */
  def latestBoardsForTokens(tokens: List[String]): Future[List[Board]]

  /** Latest stored state for each game the account (or legacy tokens) participates in. */
  def latestBoardsForAccounts(accountId: String, legacyTokens: List[String]): Future[List[Board]]

  /** Latest stored state for every game. */
  def latestBoards(): Future[List[Board]]

  def addPlayerToken(gameId: String, token: String): Future[Unit]

  /** Replace the seat-ordered account mapping on every stored state of a game. */
  def setPlayerAccounts(gameId: String, accounts: List[String]): Future[Unit]

  /** Replace the agent-controlled seats on every stored state of a game. */
  def setAgentSeats(gameId: String, seats: List[Int]): Future[Unit]

  def currentRolls(gameId: String): Future[Option[DiceRolls]]

  def insertRolls(rolls: DiceRolls): Future[Unit]

  def insertTurn(turn: Turn): Future[Unit]

  def dropGame(gameId: String): Future[Unit]
}

@Singleton
class MongoBoardRepository @Inject() (mongo: MongoSupport)(implicit ec: ExecutionContext)
  extends BoardRepository {

  private val boards: MongoCollection[Board] = mongo.database.getCollection[Board]("boards")
  private val diceRolls: MongoCollection[DiceRolls] = mongo.database.getCollection[DiceRolls]("diceRolls")
  private val turns: MongoCollection[Turn] = mongo.database.getCollection[Turn]("turns")

  override def currentBoard(gameId: String): Future[Option[Board]] =
    boards.find(equal("gameId", gameId))
      .sort(orderBy(descending("stateIndex"), descending("turnIndex")))
      .first().toFutureOption()

  override def boardAtTurn(gameId: String, turnIndex: Int): Future[Option[Board]] =
    boards.find(and(equal("gameId", gameId), equal("turnIndex", turnIndex)))
      .sort(descending("stateIndex"))
      .first().toFutureOption()

  override def allBoards(gameId: String): Future[List[Board]] =
    boards.find(equal("gameId", gameId))
      .sort(orderBy(descending("stateIndex"), descending("turnIndex")))
      .toFuture().map(_.toList)

  override def insertBoard(board: Board): Future[Unit] =
    boards.insertOne(board).toFuture().map(_ => ())

  override def boardsForTokens(tokens: List[String]): Future[List[Board]] =
    if (tokens.isEmpty) Future.successful(Nil)
    else boards.find(in("playerTokens", tokens: _*))
      .sort(orderBy(descending("stateIndex"), descending("turnIndex")))
      .toFuture().map(_.toList)

  private def accountFilter(accountId: String, legacyTokens: List[String]): Bson =
    if (legacyTokens.isEmpty) in("playerAccounts", accountId)
    else or(in("playerAccounts", accountId), in("playerTokens", legacyTokens: _*))

  override def boardsForAccounts(accountId: String, legacyTokens: List[String]): Future[List[Board]] =
    boards.find(accountFilter(accountId, legacyTokens))
      .sort(orderBy(descending("stateIndex"), descending("turnIndex")))
      .toFuture().map(_.toList)

  private val latestBoardPipeline: List[Bson] = List(
    Aggregates.sort(orderBy(ascending("gameId"), descending("stateIndex"), descending("turnIndex"))),
    Aggregates.group("$gameId",
      BsonField("board", BsonDocument.parse("""{"$first":"$$ROOT"}"""))),
    Aggregates.replaceRoot("$board")
  )

  override def latestBoardsForTokens(tokens: List[String]): Future[List[Board]] =
    if (tokens.isEmpty) Future.successful(Nil)
    else boards.aggregate(
      Aggregates.`match`(in("playerTokens", tokens: _*)) :: latestBoardPipeline
    ).toFuture().map(_.toList)

  override def latestBoardsForAccounts(accountId: String, legacyTokens: List[String]): Future[List[Board]] =
    boards.aggregate(
      Aggregates.`match`(accountFilter(accountId, legacyTokens)) :: latestBoardPipeline
    ).toFuture().map(_.toList)

  override def latestBoards(): Future[List[Board]] =
    boards.aggregate(latestBoardPipeline).toFuture().map(_.toList)

  override def addPlayerToken(gameId: String, token: String): Future[Unit] =
    boards.updateMany(
      equal("gameId", gameId),
      combine(addToSet("playerTokens", token), set("updatedAt", System.currentTimeMillis()))
    ).toFuture().map(_ => ())

  override def setPlayerAccounts(gameId: String, accounts: List[String]): Future[Unit] =
    boards.updateMany(
      equal("gameId", gameId),
      combine(set("playerAccounts", accounts), set("updatedAt", System.currentTimeMillis()))
    ).toFuture().map(_ => ())

  override def setAgentSeats(gameId: String, seats: List[Int]): Future[Unit] =
    boards.updateMany(
      equal("gameId", gameId),
      combine(set("agentSeats", seats), set("updatedAt", System.currentTimeMillis()))
    ).toFuture().map(_ => ())

  override def currentRolls(gameId: String): Future[Option[DiceRolls]] =
    diceRolls.find(equal("gameId", gameId)).sort(descending("turnIndex")).first().toFutureOption()

  override def insertRolls(rolls: DiceRolls): Future[Unit] =
    diceRolls.insertOne(rolls).toFuture().map(_ => ())

  override def insertTurn(turn: Turn): Future[Unit] =
    turns.insertOne(turn).toFuture().map(_ => ())

  override def dropGame(gameId: String): Future[Unit] = {
    val selector = equal("gameId", gameId)
    Future.sequence(Seq(
      boards.deleteMany(selector).toFuture(),
      diceRolls.deleteMany(selector).toFuture(),
      turns.deleteMany(selector).toFuture()
    )).map(_ => ())
  }
}
