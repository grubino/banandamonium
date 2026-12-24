package repositories

import com.mongodb.ConnectionString
import javax.inject.{Inject, Singleton}
import model.{BananaCard, BananaCardPlay, BananaCards, Board, DiceRolls, Monkey, Move, PieceMotion, Place, Player, Turn}
import org.bson.codecs.configuration.CodecRegistries.{fromProviders, fromRegistries}
import org.mongodb.scala._
import org.mongodb.scala.bson.codecs.Macros.createCodecProvider
import org.mongodb.scala.model.{IndexOptions, Indexes}
import play.api.{Configuration, Logging}
import play.api.inject.ApplicationLifecycle

import scala.concurrent.{ExecutionContext, Future}

/**
  * Owns the MongoDB client, the codec registry and the database handle.
  * All collections are obtained from [[database]]; codecs for the case-class
  * models are derived at compile time by the Scala driver macros.
  */
@Singleton
class MongoSupport @Inject() (configuration: Configuration, lifecycle: ApplicationLifecycle)
                             (implicit ec: ExecutionContext) extends Logging {

  private val codecRegistry = fromRegistries(
    fromProviders(
      createCodecProvider[Player](),
      createCodecProvider[Board](),
      createCodecProvider[Place](),
      createCodecProvider[Monkey](),
      createCodecProvider[PieceMotion](),
      createCodecProvider[BananaCards](),
      createCodecProvider[BananaCard](),
      createCodecProvider[BananaCardPlay](),
      createCodecProvider[Move](),
      createCodecProvider[Turn](),
      createCodecProvider[DiceRolls]()
    ),
    MongoClient.DEFAULT_CODEC_REGISTRY
  )

  private val uri = configuration.get[String]("mongodb.uri")
  private val connectionString = new ConnectionString(uri)
  private val databaseName =
    Option(connectionString.getDatabase).filter(_.nonEmpty).getOrElse("banandamonium")

  val client: MongoClient = MongoClient(uri)
  val database: MongoDatabase = client.getDatabase(databaseName).withCodecRegistry(codecRegistry)

  lifecycle.addStopHook { () =>
    Future.successful(client.close())
  }

  ensureIndexes()

  /** Index creation is idempotent; failures are logged and do not stop startup. */
  private def ensureIndexes(): Unit = {
    val players = database.getCollection("players")
    val boards = database.getCollection("boards")
    val turns = database.getCollection("turns")
    val diceRolls = database.getCollection("diceRolls")

    val creations = Seq(
      players.createIndex(Indexes.ascending("name"), IndexOptions().unique(true)),
      players.createIndex(Indexes.ascending("tokens")),
      boards.createIndex(Indexes.compoundIndex(Indexes.ascending("gameId"), Indexes.descending("turnIndex"))),
      boards.createIndex(
        Indexes.compoundIndex(
          Indexes.ascending("gameId"),
          Indexes.descending("stateIndex"),
          Indexes.descending("turnIndex"))),
      boards.createIndex(Indexes.ascending("playerTokens")),
      boards.createIndex(Indexes.ascending("playerAccounts")),
      turns.createIndex(
        Indexes.compoundIndex(Indexes.descending("turnIndex"), Indexes.descending("gameId")),
        IndexOptions().unique(true)),
      diceRolls.createIndex(Indexes.compoundIndex(Indexes.descending("turnIndex"), Indexes.descending("gameId")))
    )

    Future.sequence(creations.map(_.toFuture())).recover {
      case e: Throwable => logger.warn(s"Could not ensure MongoDB indexes: ${e.getMessage}")
    }
    ()
  }
}
