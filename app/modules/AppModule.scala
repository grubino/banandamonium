package modules

import play.api.inject._
import play.api.{Configuration, Environment}
import repositories.{BoardRepository, MongoBoardRepository, MongoPlayerRepository, PlayerRepository}

/** Binds repository interfaces to their MongoDB-backed implementations. */
class AppModule extends Module {
  override def bindings(environment: Environment, configuration: Configuration): Seq[Binding[_]] =
    Seq(
      bind[PlayerRepository].to[MongoPlayerRepository],
      bind[BoardRepository].to[MongoBoardRepository]
    )
}
