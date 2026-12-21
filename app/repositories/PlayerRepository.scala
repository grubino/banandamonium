package repositories

import javax.inject.{Inject, Singleton}
import model.Player
import org.mongodb.scala._
import org.mongodb.scala.model.Filters.equal
import org.mongodb.scala.model.Updates.push

import scala.concurrent.{ExecutionContext, Future}

trait PlayerRepository {
  /** Creates the player. Returns false when the name is already taken. */
  def create(player: Player): Future[Boolean]

  def findByName(name: String): Future[Option[Player]]

  def findByToken(token: String): Future[Option[Player]]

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

  override def addToken(name: String, token: String): Future[Unit] =
    players.updateOne(equal("name", name), push("tokens", token)).toFuture().map(_ => ())
}
