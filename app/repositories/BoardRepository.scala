package repositories

import javax.inject.{Inject, Singleton}
import model.{Board, DiceRolls, Turn}
import org.mongodb.scala._
import org.mongodb.scala.model.Filters.{and, equal, in}
import org.mongodb.scala.model.Sorts.{descending, orderBy}
import org.mongodb.scala.model.Updates.addToSet

import scala.concurrent.{ExecutionContext, Future}

trait BoardRepository {
  def currentBoard(gameId: String): Future[Option[Board]]

  def boardAtTurn(gameId: String, turnIndex: Int): Future[Option[Board]]

  def allBoards(gameId: String): Future[List[Board]]

  def insertBoard(board: Board): Future[Unit]

  /** Boards where any of the given player tokens participates. */
  def boardsForTokens(tokens: List[String]): Future[List[Board]]

  def addPlayerToken(gameId: String, token: String): Future[Unit]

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

  override def addPlayerToken(gameId: String, token: String): Future[Unit] =
    boards.updateMany(equal("gameId", gameId), addToSet("playerTokens", token)).toFuture().map(_ => ())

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
