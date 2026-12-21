package auth

import javax.inject.Inject
import model.Player
import play.api.mvc._
import repositories.PlayerRepository

import scala.concurrent.{ExecutionContext, Future}

/** A request whose caller has been resolved from a token in the Authorization header. */
case class AuthenticatedRequest[A](player: Player, token: String, request: Request[A])
  extends WrappedRequest[A](request)

/**
  * Resolves the caller from the Authorization header, which may hold either a
  * raw token or a standard "Bearer <token>" value. Composed with the default
  * Action via `Action andThen tokenAction`.
  */
class TokenAction @Inject() (players: PlayerRepository)(implicit ec: ExecutionContext)
  extends ActionRefiner[Request, AuthenticatedRequest] {

  override protected def executionContext: ExecutionContext = ec

  override protected def refine[A](request: Request[A]): Future[Either[Result, AuthenticatedRequest[A]]] =
    extractToken(request) match {
      case None => Future.successful(Left(Results.Unauthorized))
      case Some(token) =>
        players.findByToken(token).map {
          case Some(player) => Right(AuthenticatedRequest(player, token, request))
          case None => Left(Results.Unauthorized)
        }
    }

  private def extractToken(request: RequestHeader): Option[String] =
    request.headers.get("Authorization").map(_.trim).flatMap { header =>
      if (header.regionMatches(true, 0, "Bearer ", 0, 7)) Some(header.substring(7).trim) else Some(header)
    }.filter(_.nonEmpty)
}
