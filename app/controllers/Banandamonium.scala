package controllers

import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.UUID
import javax.inject.Inject

import at.favre.lib.crypto.bcrypt.BCrypt
import agent.AgentService
import auth.{AuthenticatedRequest, TokenAction}
import model._
import play.api.{Environment, Mode}
import play.api.libs.json._
import play.api.mvc._
import repositories.{BoardRepository, PlayerRepository}

import scala.concurrent.{ExecutionContext, Future}
import scala.util.Random

class Banandamonium @Inject() (
    cc: ControllerComponents,
    players: PlayerRepository,
    boards: BoardRepository,
    tokenAction: TokenAction,
    agentService: AgentService,
    environment: Environment
)(implicit ec: ExecutionContext)
  extends AbstractController(cc) {

  import JsonFormatters._

  private val Authenticated: ActionBuilder[AuthenticatedRequest, AnyContent] =
    Action andThen tokenAction

  // Changes on every server start so asset URLs bust browser caches.
  private val buildId: String = System.currentTimeMillis().toString

  // --- seat ownership / legacy compatibility --------------------------------

  private def seatForPlayer(board: Board, player: Player): Option[Int] =
    if (board.playerAccounts.nonEmpty) {
      board.seatForAccount(player.name)
    } else {
      val index = board.playerTokens.indexWhere(player.tokens.contains)
      if (index >= 0) Some(index) else None
    }

  private def authorizeSeat(board: Board, player: Player, playerId: Int): Either[Result, Unit] =
    if (playerId < 0 || playerId >= board.playerCount) {
      Left(BadRequest("invalid player index"))
    } else {
      seatForPlayer(board, player) match {
        case Some(seat) if seat == playerId => Right(())
        case _ => Left(Forbidden("you are not seated at player " + playerId))
      }
    }

  private def participates(board: Board, player: Player): Boolean =
    seatForPlayer(board, player).isDefined

  /** Resolve seat accounts for a legacy board, returning blanks for unknown seats. */
  private def resolveBoardAccounts(board: Board): Future[List[String]] =
    if (board.playerAccounts.nonEmpty) Future.successful(board.playerAccounts)
    else if (board.playerTokens.isEmpty) Future.successful(Nil)
    else players.namesForTokens(board.playerTokens).map { names =>
      board.playerTokens.map(token => names.getOrElse(token, ""))
    }

  private def resolveLegacyTokenNames(boardsList: List[Board]): Future[Map[String, String]] = {
    val tokens = boardsList.filter(_.playerAccounts.isEmpty).flatMap(_.playerTokens).distinct
    players.namesForTokens(tokens)
  }

  private def withSeatBoard(id: String, player: Player, playerId: Int)
                           (body: Board => Future[Result]): Future[Result] =
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(board) =>
        authorizeSeat(board, player, playerId) match {
          case Left(result) => Future.successful(result)
          case Right(_) if board.isAgentSeat(playerId) =>
            Future.successful(Conflict(Json.obj("error" -> "AI is playing this seat")))
          case Right(_) => body(board)
        }
    }

  private def kickAgent(gameId: String): Unit = agentService.kick(gameId)

  private def sessionPlayer(request: RequestHeader): Future[Option[Player]] =
    request.session.get("token").map(_.trim).filter(_.nonEmpty) match {
      case Some(token) => players.findByToken(token)
      case None => Future.successful(None)
    }

  // --- users ----------------------------------------------------------------

  def createUser: Action[JsValue] = Action.async(parse.json) { implicit request =>
    request.body.validate[RegistrationRequest].fold(
      _ => Future.successful(BadRequest(Json.obj("error" -> "invalid registration request"))),
      registration => {
        if (Board.isAgentAccount(registration.name)) {
          Future.successful(BadRequest(Json.obj("error" -> "reserved player name")))
        } else {
          val hash = BCrypt.withDefaults().hashToString(12, registration.password.toCharArray)
          players.create(Player(registration.name, hash, List.empty)).map {
            case true => Ok(Json.obj("name" -> registration.name))
            case false => Conflict(Json.obj("error" -> "user already exists"))
          }
        }
      }
    ).recover {
      case e: Throwable => InternalServerError(Json.obj("error" -> e.getMessage))
    }
  }

  def authenticate: Action[JsValue] = Action.async(parse.json) { implicit request =>
    request.body.validate[LoginRequest].fold(
      _ => Future.successful(BadRequest(Json.obj("error" -> "invalid login request"))),
      login => players.findByName(login.userName).flatMap {
        case Some(player) =>
          val verified = BCrypt.verifyer().verify(login.password.toCharArray, player.passwordHash).verified
          if (verified) {
            val token = UUID.randomUUID().toString
            players.addToken(player.name, token).map { _ =>
              Ok(Json.obj("token" -> token)).withSession("token" -> token)
            }
          } else {
            Future.successful(Unauthorized)
          }
        case None => Future.successful(NotFound)
      }
    ).recover {
      case e: Throwable => InternalServerError(Json.obj("error" -> e.getMessage))
    }
  }

  def logout: Action[AnyContent] = Action {
    Ok(Json.obj("ok" -> true)).withNewSession
  }

  def logoutRedirect: Action[AnyContent] = Action {
    Redirect("/login?logout=1").withNewSession
  }

  // --- boards ---------------------------------------------------------------

  def createBoard(id: String, playerCount: Int, diceCount: Int, maxStack: Int): Action[AnyContent] =
    Authenticated.async { implicit request =>
      boards.currentBoard(id).flatMap {
        case Some(_) =>
          Future.successful(Conflict(Json.obj("error" -> "game id already exists")))
        case None =>
          val now = System.currentTimeMillis()
          val newBoard = Board(
            gameId = id,
            playerTokens = Nil,
            layers = LayerGenerator.generateLayers(playerCount),
            monkeyStarts = MonkeyStartGenerator.generateMonkeyStarts(playerCount, 7),
            maxStack = maxStack,
            diceCount = diceCount,
            currentPlayer = 0,
            turnIndex = 0,
            playerCount = playerCount,
            bananaCards = BananaCards.initial(BananaDeck.shuffled()),
            createdAt = Some(now),
            updatedAt = Some(now),
            playerAccounts = List(request.player.name))
          boards.insertBoard(newBoard).map(_ => Created(Json.toJson(newBoard)))
      }
    }

  def joinBoard(id: String): Action[AnyContent] = Authenticated.async { implicit request =>
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(board) =>
        resolveBoardAccounts(board).flatMap { accounts =>
          val existingSeat = accounts.indexOf(request.player.name)
          if (existingSeat >= 0) {
            Future.successful(Ok(Json.obj("playerId" -> existingSeat)))
          } else if (board.hasWinner) {
            Future.successful(Conflict(Json.obj("error" -> "game is already finished")))
          } else if (accounts.length >= board.playerCount) {
            Future.successful(Conflict(Json.obj("error" -> "board is full")))
          } else {
            val seat = accounts.length
            boards.setPlayerAccounts(id, accounts :+ request.player.name)
              .map(_ => Ok(Json.obj("playerId" -> seat)))
          }
        }
    }
  }

  def getTokenBoards: Action[AnyContent] = Authenticated.async { implicit request =>
    boards.boardsForAccounts(request.player.name, request.player.tokens)
      .map(bs => Ok(Json.toJson(bs)))
  }

  def me: Action[AnyContent] = Authenticated { implicit request =>
    Ok(Json.obj("name" -> request.player.name)).withSession("token" -> request.token)
  }

  private def sortedSummaries(summaries: List[GameSummary]): List[GameSummary] =
    summaries.sortWith { (left, right) =>
      val leftTime = left.updatedAt.getOrElse(Long.MinValue)
      val rightTime = right.updatedAt.getOrElse(Long.MinValue)
      if (leftTime != rightTime) leftTime > rightTime else left.gameId < right.gameId
    }

  def activeGames: Action[AnyContent] = Authenticated.async { implicit request =>
    boards.latestBoardsForAccounts(request.player.name, request.player.tokens).flatMap { latest =>
      resolveLegacyTokenNames(latest).map { names =>
        val summaries = latest
          .map(GameSummary.fromBoard(_, Set(request.player.name), names))
          .filter(s => s.status != GameSummary.Finished && s.yourSeat.isDefined)
        Ok(Json.toJson(sortedSummaries(summaries)))
      }
    }
  }

  def gameHistory: Action[AnyContent] = Authenticated.async { implicit request =>
    boards.latestBoardsForAccounts(request.player.name, request.player.tokens).flatMap { latest =>
      resolveLegacyTokenNames(latest).map { names =>
        val summaries = latest
          .map(GameSummary.fromBoard(_, Set(request.player.name), names))
          .filter(s => s.status == GameSummary.Finished && s.yourSeat.isDefined)
        Ok(Json.toJson(sortedSummaries(summaries)))
      }
    }
  }

  def searchGames(q: String): Action[AnyContent] = Authenticated.async { implicit request =>
    boards.latestBoards().flatMap { latest =>
      val joinable = latest.filter { board =>
        !board.hasWinner &&
          board.joinedPlayerCount < board.playerCount &&
          !participates(board, request.player)
      }
      resolveLegacyTokenNames(joinable).map { names =>
        val needle = Option(q).getOrElse("").trim.toLowerCase
        val summaries = joinable
          .map(GameSummary.fromBoard(_, Set(request.player.name), names))
          .filter(s => s.status == GameSummary.Open)
          .filter { summary =>
            needle.isEmpty ||
              summary.gameId.toLowerCase.contains(needle) ||
              summary.players.exists(_.name.toLowerCase.contains(needle))
          }
        Ok(Json.toJson(sortedSummaries(summaries).take(20)))
      }
    }
  }

  private def newRoll(gameId: String, turnIndex: Int, diceCount: Int): DiceRolls =
    DiceRolls(gameId, turnIndex, List.fill(diceCount)(Random.nextInt(6) + 1))

  def roll(id: String, playerId: Int): Action[AnyContent] = Authenticated.async { implicit request =>
    withSeatBoard(id, request.player, playerId) { board =>
      if (board.hasWinner) {
        Future.successful(BadRequest("game is already won"))
      } else if (board.currentPlayer != playerId) {
        Future.successful(BadRequest("out of turn"))
      } else if (board.awaitingEndTurn) {
        Future.successful(BadRequest("turn is awaiting end"))
      } else {
        boards.currentRolls(id).flatMap {
          case Some(existing) if existing.turnIndex == board.turnIndex =>
            Future.successful(Ok(Json.toJson(existing)))
          case _ =>
            val rolls = newRoll(id, board.turnIndex, board.diceCount)
            boards.insertRolls(rolls).map { _ =>
              kickAgent(id)
              Created(Json.toJson(rolls))
            }
        }
      }
    }.recover {
      case e: Throwable => InternalServerError("could not roll: " + e.getMessage)
    }
  }

  def move(id: String, playerId: Int): Action[JsValue] =
    Authenticated.async(parse.json) { implicit request =>
      request.body.validate[Turn].fold(
        _ => Future.successful(BadRequest("invalid move object")),
        turn => {
          if (turn.playerIndex != playerId || turn.moves.exists(_.playerId != playerId)) {
            Future.successful(BadRequest("move payload does not match player seat"))
          } else {
            withSeatBoard(id, request.player, playerId) { board =>
              if (board.hasWinner) {
                Future.successful(BadRequest("game is already won"))
              } else if (board.awaitingEndTurn) {
                Future.successful(BadRequest("turn is awaiting end"))
              } else if (board.currentPlayer != playerId) {
                Future.successful(BadRequest("out of turn"))
              } else {
                boards.currentRolls(id).flatMap {
                  case None =>
                    Future.failed(new IllegalStateException("no rolls found"))
                  case Some(rolls) if rolls.turnIndex != board.turnIndex =>
                    Future.successful(BadRequest("no rolls found for this turn"))
                  case Some(rolls) =>
                    val newBoard = board.consumeDiceOrPause(turn.moves, rolls.diceRolls).withNextState
                    val storedTurn = turn.copy(turnIndex = Some(board.turnIndex))
                    boards.insertBoard(newBoard).zip(boards.insertTurn(storedTurn))
                      .map { _ =>
                        kickAgent(id)
                        Ok(Json.toJson(turn))
                      }
                }
              }
            }.recover {
              case e: Throwable => BadRequest("could not advance board: " + e.getMessage)
            }
          }
        }
      )
    }

  def claimStuck(id: String, playerId: Int): Action[AnyContent] = Authenticated.async { implicit request =>
    withSeatBoard(id, request.player, playerId) { board =>
      if (board.hasWinner) {
        Future.successful(BadRequest("game is already won"))
      } else if (board.currentPlayer != playerId) {
        Future.successful(BadRequest("out of turn"))
      } else if (board.awaitingEndTurn) {
        Future.successful(BadRequest("turn is awaiting end"))
      } else {
        boards.currentRolls(id).flatMap {
          case None => Future.successful(BadRequest("no rolls found for this turn"))
          case Some(rolls) if rolls.turnIndex != board.turnIndex =>
            Future.successful(BadRequest("no rolls found for this turn"))
          case Some(rolls) =>
            try {
              val stored = board.claimStuckRoll(rolls.diceRolls).withNextState
              boards.insertBoard(stored).map { _ =>
                kickAgent(id)
                Ok(Json.toJson(stored))
              }
            } catch {
              case e: Throwable =>
                Future.successful(BadRequest("could not award stuck banana card: " + e.getMessage))
            }
        }
      }
    }
  }

  def playCard(id: String, playerId: Int): Action[JsValue] =
    Authenticated.async(parse.json) { implicit request =>
      request.body.validate[BananaCardPlay].fold(
        _ => Future.successful(BadRequest("invalid card play object")),
        play => {
          withSeatBoard(id, request.player, playerId) { board =>
            if (board.hasWinner) {
              Future.successful(BadRequest("game is already won"))
            } else if (board.currentPlayer != playerId) {
              Future.successful(BadRequest("out of turn"))
            } else {
              try {
                val played = board.playBananaCard(playerId, play.cardId, play.targets)
                val finalized =
                  if (played.awaitingEndTurn && played.bananaCards.hand(playerId).isEmpty) played.finishTurn()
                  else played
                val stored = finalized.withNextState
                boards.insertBoard(stored).map { _ =>
                  kickAgent(id)
                  Ok(Json.toJson(stored))
                }
              } catch {
                case e: Throwable => Future.successful(BadRequest("could not play card: " + e.getMessage))
              }
            }
          }
        })
    }

  def endTurn(id: String, playerId: Int): Action[AnyContent] = Authenticated.async { implicit request =>
    withSeatBoard(id, request.player, playerId) { board =>
      if (board.hasWinner) {
        Future.successful(BadRequest("game is already won"))
      } else if (board.currentPlayer != playerId) {
        Future.successful(BadRequest("out of turn"))
      } else if (!board.awaitingEndTurn) {
        Future.successful(BadRequest("turn is not awaiting end"))
      } else {
        val stored = board.finishTurn().withNextState
        boards.insertBoard(stored).map { _ =>
          kickAgent(id)
          Ok(Json.toJson(stored))
        }
      }
    }
  }

  def getRolls(id: String): Action[AnyContent] = Authenticated.async { implicit request =>
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(board) =>
        seatForPlayer(board, request.player) match {
          case Some(seat) if seat == board.currentPlayer =>
            boards.currentRolls(id).map {
              case Some(rolls) => Ok(Json.toJson(rolls))
              case None => NotFound(Json.obj("error" -> "no rolls found"))
            }
          case _ => Future.successful(Forbidden("you are not the active player"))
        }
    }
  }

  def getMoves(id: String, playerId: Int): Action[AnyContent] = Authenticated.async { implicit request =>
    withSeatBoard(id, request.player, playerId) { board =>
      if (board.hasWinner) {
        Future.successful(BadRequest("game is already won"))
      } else {
        boards.currentRolls(id).flatMap {
          case Some(rolls) if rolls.turnIndex == board.turnIndex =>
            if (board.awaitingEndTurn) {
              Future.successful(BadRequest("turn is awaiting end"))
            } else if (board.currentPlayer != playerId) {
              Future.successful(BadRequest("out of turn"))
            } else {
              Future.successful(Ok(Json.toJson(board.possibleTurnOptions(playerId, rolls.diceRolls))))
            }
          case _ if board.awaitingEndTurn =>
            Future.successful(BadRequest("turn is awaiting end"))
          case _ => Future.successful(BadRequest("no rolls found"))
        }
      }
    }.recover {
      case e: Throwable => InternalServerError(Json.obj("error" -> e.getMessage))
    }
  }

  def getBoard(id: String, turnIndex: Int): Action[AnyContent] = Authenticated.async { implicit request =>
    boards.currentBoard(id).flatMap {
      case None =>
        Future.successful(NotFound("board " + id + " at turn " + turnIndex + " not found"))
      case Some(current) if !participates(current, request.player) =>
        Future.successful(Forbidden("you are not a participant in board " + id))
      case Some(_) =>
        boards.boardAtTurn(id, turnIndex).map {
          case Some(b) => Ok(Json.toJson(b))
          case None => NotFound("board " + id + " at turn " + turnIndex + " not found")
        }
    }
  }

  def getBoards(id: String): Action[AnyContent] = Authenticated.async { implicit request =>
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(current) if !participates(current, request.player) =>
        Future.successful(Forbidden("you are not a participant in board " + id))
      case Some(_) =>
        boards.allBoards(id).map { bs =>
          kickAgent(id)
          Ok(Json.toJson(bs))
        }
    }
  }

  def dropBoard(id: String): Action[AnyContent] = Authenticated.async { implicit request =>
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(board) =>
        seatForPlayer(board, request.player) match {
          case Some(0) => boards.dropGame(id).map(_ => NoContent)
          case _ => Future.successful(Forbidden("only the game creator can delete this game"))
        }
    }
  }

  // --- AI player agent ------------------------------------------------------

  def addAgentSeat(id: String): Action[AnyContent] = Authenticated.async { implicit request =>
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(board) if board.hasWinner =>
        Future.successful(Conflict(Json.obj("error" -> "game is already finished")))
      case Some(board) if !seatForPlayer(board, request.player).contains(0) =>
        Future.successful(Forbidden("only the game creator can add an AI player"))
      case Some(board) =>
        resolveBoardAccounts(board).flatMap { accounts =>
          if (accounts.length >= board.playerCount) {
            Future.successful(Conflict(Json.obj("error" -> "board is full")))
          } else {
            val seat = accounts.length
            val placeholder = Board.AgentAccountPrefix + id + ":" + seat + ":" + UUID.randomUUID()
            val updatedSeats = (board.agentSeats :+ seat).distinct.sorted
            boards.setPlayerAccounts(id, accounts :+ placeholder).flatMap { _ =>
              boards.setAgentSeats(id, updatedSeats).map { _ =>
                kickAgent(id)
                Ok(Json.obj("playerId" -> seat, "isAgent" -> true))
              }
            }
          }
        }
    }
  }

  def toggleAgentSeat(id: String, seat: Int): Action[JsValue] =
    Authenticated.async(parse.json) { implicit request =>
      (request.body \ "enabled").asOpt[Boolean] match {
        case None => Future.successful(BadRequest("enabled boolean is required"))
        case Some(enabled) =>
          boards.currentBoard(id).flatMap {
            case None => Future.successful(NotFound("board " + id + " doesn't exist"))
            case Some(board) if board.hasWinner =>
              Future.successful(Conflict(Json.obj("error" -> "game is already finished")))
            case Some(board) if seat < 0 || seat >= board.playerCount =>
              Future.successful(BadRequest("invalid player index"))
            case Some(board) =>
              resolveBoardAccounts(board).flatMap { accounts =>
                if (seat >= accounts.length) {
                  Future.successful(BadRequest("seat is not occupied"))
                } else {
                  val ownerSeat = seatForPlayer(board, request.player)
                  val creator = ownerSeat.contains(0)
                  val seatOwner = ownerSeat.contains(seat)
                  val isBot = Board.isAgentAccount(accounts(seat))
                  if (!creator && !seatOwner) {
                    Future.successful(Forbidden("only the seat owner or creator can control this seat"))
                  } else if (isBot && !enabled) {
                    Future.successful(BadRequest("AI seats cannot be disabled"))
                  } else {
                    val updated =
                      if (enabled) (board.agentSeats :+ seat).distinct.sorted
                      else board.agentSeats.filterNot(_ == seat)
                    boards.setAgentSeats(id, updated).map { _ =>
                      if (enabled) kickAgent(id)
                      Ok(Json.obj("agentSeats" -> updated, "enabled" -> updated.contains(seat)))
                    }
                  }
                }
              }
          }
      }
    }

  def agentStep(id: String): Action[AnyContent] = Authenticated.async { implicit request =>
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(board) if !participates(board, request.player) =>
        Future.successful(Forbidden("you are not a participant in board " + id))
      case Some(_) =>
        agentService.runDue(id).map { run =>
          val snapshot = run.board.map { b =>
            Json.obj(
              "currentPlayer" -> b.currentPlayer,
              "turnIndex" -> b.turnIndex,
              "winnerId" -> b.winnerId,
              "agentSeats" -> b.agentSeats)
          }.getOrElse(Json.obj())
          val base = Json.obj(
            "played" -> run.played,
            "turns" -> run.turns,
            "message" -> run.message)
          Ok(base ++ snapshot)
        }
    }
  }

  def assistTurn(id: String): Action[AnyContent] = Authenticated.async { implicit request =>
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(board) if board.hasWinner =>
        Future.successful(Conflict(Json.obj("error" -> "game is already finished")))
      case Some(board) if !participates(board, request.player) =>
        Future.successful(Forbidden("you are not a participant in board " + id))
      case Some(board) =>
        seatForPlayer(board, request.player) match {
          case Some(seat) if board.currentPlayer == seat && !board.isAgentSeat(seat) =>
            agentService.runTurnForSeat(id, seat).map { outcome =>
              kickAgent(id)
              val snapshot = outcome.board.map { b =>
                Json.obj(
                  "currentPlayer" -> b.currentPlayer,
                  "turnIndex" -> b.turnIndex,
                  "winnerId" -> b.winnerId)
              }.getOrElse(Json.obj())
              Ok(Json.obj("played" -> outcome.played, "turns" -> outcome.turns) ++ snapshot)
            }.recover {
              case e: Throwable => InternalServerError(Json.obj("error" -> e.getMessage))
            }
          case Some(_) => Future.successful(Conflict(Json.obj("error" -> "it is not your turn")))
          case None => Future.successful(Forbidden("you are not seated in board " + id))
        }
    }
  }

  // --- views / misc ---------------------------------------------------------

  def index(gameId: String, playerId: Int): Action[AnyContent] = Action.async { implicit request =>
    sessionPlayer(request).flatMap {
      case None =>
        val next = URLEncoder.encode(request.uri, StandardCharsets.UTF_8)
        Future.successful(Redirect("/login?next=" + next))
      case Some(player) =>
        boards.currentBoard(gameId).flatMap {
          case None => Future.successful(NotFound("board " + gameId + " doesn't exist"))
          case Some(board) if playerId < 0 || playerId >= board.playerCount =>
            Future.successful(BadRequest("invalid player index"))
          case Some(board) =>
            seatForPlayer(board, player) match {
              case Some(seat) if seat == playerId =>
                Future.successful(Ok(views.html.banandamonium(
                  gameId, playerId, environment.mode == Mode.Dev, buildId)))
              case _ =>
                Future.successful(Forbidden(views.html.forbidden(
                  gameId, playerId, environment.mode == Mode.Dev, buildId)))
            }
        }
    }
  }

  private def authView(mode: String): Action[AnyContent] =
    Action { Ok(views.html.auth(mode, environment.mode == Mode.Dev, buildId)) }

  def rootRedirect: Action[AnyContent] = Action { Redirect("/login") }

  def loginView: Action[AnyContent] = authView("login")

  def signupView: Action[AnyContent] = authView("signup")

  def dashboardView: Action[AnyContent] =
    Action { Ok(views.html.dashboard(environment.mode == Mode.Dev, buildId)) }

  def mainMenuRedirect: Action[AnyContent] = Action { Redirect("/dashboard") }

  def healthcheck: Action[AnyContent] = Action { Ok("SUCCESS") }
}
