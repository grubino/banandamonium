package repositories

import javax.inject.{Inject, Singleton}
import model.Player
import org.mongodb.scala._
import org.mongodb.scala.model.Filters.{equal, in}
import org.mongodb.scala.model.Updates.push

import scala.concurrent.{ExecutionContext, Future}

trait PlayerRepository {
  /** Creates the player. Returns false when the name is already taken. */
  def create(player: Player): Future[Boolean]

  def findByName(name: String): Future[Option[Player]]

  def findByToken(token: String): Future[Option[Player]]

  /** Resolves any of the supplied tokens to the owning registered player's name. */
  def namesForTokens(tokens: List[String]): Future[Map[String, String]]

  def addToken(name: String, token: String): Future[Unit]
}

@Singleton
class MongoPlayerRepository @Inject() (mongo: MongoSupport)(implicit ec: ExecutionContext)
  extends PlayerRepository {

  private val players: MongoCollection[Player] = mongo.database.getCollection[Player]("players")

  override def create(player: Player): Future[Boolean] =
    findByName(player.name).flatMap {
      case Some(_) => Future.successful(false)
      case None => players.insertOne(player).toFuture().map(_ => true)
    }

  override def findByName(name: String): Future[Option[Player]] =
    players.find(equal("name", name)).first().toFutureOption()

  override def findByToken(token: String): Future[Option[Player]] =
    players.find(equal("tokens", token)).first().toFutureOption()

  override def namesForTokens(tokens: List[String]): Future[Map[String, String]] = {
    val wanted = tokens.distinct
    if (wanted.isEmpty) Future.successful(Map.empty)
    else players.find(in("tokens", wanted: _*)).toFuture().map { found =>
      val wantedSet = wanted.toSet
      found.flatMap { player =>
        player.tokens.collect { case token if wantedSet.contains(token) => token -> player.name }
      }.toMap
    }
  }

  override def addToken(name: String, token: String): Future[Unit] =
    players.updateOne(equal("name", name), push("tokens", token)).toFuture().map(_ => ())
}
