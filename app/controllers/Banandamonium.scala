package controllers

import java.util.UUID
import javax.inject.Inject

import at.favre.lib.crypto.bcrypt.BCrypt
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
    environment: Environment
)(implicit ec: ExecutionContext)
  extends AbstractController(cc) {

  import JsonFormatters._

  private val Authenticated: ActionBuilder[AuthenticatedRequest, AnyContent] =
    Action andThen tokenAction

  // Changes on every server start so asset URLs bust browser caches.
  private val buildId: String = System.currentTimeMillis().toString

  // --- users ----------------------------------------------------------------

  def createUser: Action[JsValue] = Action.async(parse.json) { implicit request =>
    request.body.validate[RegistrationRequest].fold(
      _ => Future.successful(BadRequest(Json.obj("error" -> "invalid registration request"))),
      registration => {
        val hash = BCrypt.withDefaults().hashToString(12, registration.password.toCharArray)
        players.create(Player(registration.name, hash, List.empty)).map {
          case true => Ok(Json.obj("name" -> registration.name))
          case false => Conflict(Json.obj("error" -> "user already exists"))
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
            players.addToken(player.name, token).map(_ => Ok(Json.obj("token" -> token)))
          } else {
            Future.successful(Unauthorized)
          }
        case None => Future.successful(NotFound)
      }
    ).recover {
      case e: Throwable => InternalServerError(Json.obj("error" -> e.getMessage))
    }
  }

  // --- boards ---------------------------------------------------------------

  def createBoard(id: String, playerCount: Int, diceCount: Int, maxStack: Int): Action[AnyContent] =
    Authenticated.async { implicit request =>
      val newBoard = Board(
        gameId = id,
        playerTokens = List(request.token),
        layers = LayerGenerator.generateLayers(playerCount),
        monkeyStarts = MonkeyStartGenerator.generateMonkeyStarts(playerCount, 7),
        maxStack = maxStack,
        diceCount = diceCount,
        currentPlayer = 0,
        turnIndex = 0,
        playerCount = playerCount,
        bananaCards = BananaCards.initial(BananaDeck.shuffled()))
      boards.insertBoard(newBoard).map(_ => Created(Json.toJson(newBoard)))
    }

  def joinBoard(id: String): Action[AnyContent] = Authenticated.async { implicit request =>
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(board) if board.playerTokens.contains(request.token) =>
        Future.successful(Ok(Json.obj("playerId" -> board.playerTokens.indexOf(request.token))))
      case Some(board) if board.playerTokens.length >= board.playerCount =>
        Future.successful(Conflict(Json.obj("error" -> "board is full")))
      case Some(board) =>
        val seat = board.playerTokens.length
        boards.addPlayerToken(id, request.token).map(_ => Ok(Json.obj("playerId" -> seat)))
    }
  }

  def getTokenBoards: Action[AnyContent] = Authenticated.async { implicit request =>
    boards.boardsForTokens(request.player.tokens).map(bs => Ok(Json.toJson(bs)))
  }

  private def newRoll(gameId: String, turnIndex: Int, diceCount: Int): DiceRolls =
    DiceRolls(gameId, turnIndex, List.fill(diceCount)(Random.nextInt(6) + 1))

  def roll(id: String, playerId: Int): Action[AnyContent] = Action.async { implicit request =>
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(board) if board.hasWinner =>
        Future.successful(BadRequest("game is already won"))
      case Some(board) if board.currentPlayer != playerId =>
        Future.successful(BadRequest("out of turn"))
      case Some(board) if board.awaitingEndTurn =>
        Future.successful(BadRequest("turn is awaiting end"))
      case Some(board) =>
        boards.currentRolls(id).flatMap {
          case Some(existing) if existing.turnIndex == board.turnIndex =>
            Future.successful(Ok(Json.toJson(existing)))
          case _ =>
            val rolls = newRoll(id, board.turnIndex, board.diceCount)
            boards.insertRolls(rolls).map(_ => Created(Json.toJson(rolls)))
        }
    }.recover {
      case e: Throwable => InternalServerError("could not roll: " + e.getMessage)
    }
  }

  def move(id: String, playerId: Int): Action[JsValue] = Action.async(parse.json) { implicit request =>
    request.body.validate[Turn].fold(
      _ => Future.successful(BadRequest("invalid move object")),
      turn => {
        (boards.currentBoard(id) zip boards.currentRolls(id)).flatMap {
          case (Some(board), _) if board.hasWinner =>
            Future.successful(BadRequest("game is already won"))
          case (Some(board), Some(rolls)) if board.awaitingEndTurn =>
            Future.successful(BadRequest("turn is awaiting end"))
          case (Some(board), Some(rolls)) if board.currentPlayer != playerId =>
            Future.successful(BadRequest("out of turn"))
          case (Some(board), Some(rolls)) if rolls.turnIndex != board.turnIndex =>
            Future.successful(BadRequest("no rolls found for this turn"))
          case (Some(board), Some(rolls)) =>
            val newBoard = board.consumeDiceOrPause(turn.moves, rolls.diceRolls).withNextState
            val storedTurn = turn.copy(turnIndex = Some(board.turnIndex))
            boards.insertBoard(newBoard).zip(boards.insertTurn(storedTurn)).map(_ => Ok(Json.toJson(turn)))
          case (Some(_), None) =>
            Future.failed(new IllegalStateException("no rolls found"))
          case (None, _) =>
            Future.failed(new IllegalAccessException("no board found"))
        }.recover {
          case e: Throwable => BadRequest("could not advance board: " + e.getMessage)
        }
      }
    )
  }

  def claimStuck(id: String, playerId: Int): Action[AnyContent] = Action.async { _ =>
    (boards.currentBoard(id) zip boards.currentRolls(id)).flatMap {
      case (None, _) =>
        Future.successful(NotFound("board " + id + " doesn't exist"))
      case (Some(board), _) if board.hasWinner =>
        Future.successful(BadRequest("game is already won"))
      case (Some(board), _) if board.currentPlayer != playerId =>
        Future.successful(BadRequest("out of turn"))
      case (Some(board), _) if board.awaitingEndTurn =>
        Future.successful(BadRequest("turn is awaiting end"))
      case (Some(_), None) =>
        Future.successful(BadRequest("no rolls found for this turn"))
      case (Some(board), Some(rolls)) if rolls.turnIndex != board.turnIndex =>
        Future.successful(BadRequest("no rolls found for this turn"))
      case (Some(board), Some(rolls)) =>
        try {
          val stored = board.claimStuckRoll(rolls.diceRolls).withNextState
          boards.insertBoard(stored).map(_ => Ok(Json.toJson(stored)))
        } catch {
          case e: Throwable =>
            Future.successful(BadRequest("could not award stuck banana card: " + e.getMessage))
        }
    }
  }

  def playCard(id: String, playerId: Int): Action[JsValue] = Action.async(parse.json) { implicit request =>
    request.body.validate[BananaCardPlay].fold(
      _ => Future.successful(BadRequest("invalid card play object")),
      play => {
        boards.currentBoard(id).flatMap {
          case None => Future.successful(NotFound("board " + id + " doesn't exist"))
          case Some(board) if board.hasWinner =>
            Future.successful(BadRequest("game is already won"))
          case Some(board) if board.currentPlayer != playerId =>
            Future.successful(BadRequest("out of turn"))
          case Some(board) =>
            try {
              val played = board.playBananaCard(playerId, play.cardId, play.targets)
              val finalized =
                if (played.awaitingEndTurn && played.bananaCards.hand(playerId).isEmpty) played.finishTurn()
                else played
              val stored = finalized.withNextState
              boards.insertBoard(stored).map(_ => Ok(Json.toJson(stored)))
            } catch {
              case e: Throwable => Future.successful(BadRequest("could not play card: " + e.getMessage))
            }
        }
      })
  }

  def endTurn(id: String, playerId: Int): Action[AnyContent] = Action.async { _ =>
    boards.currentBoard(id).flatMap {
      case None => Future.successful(NotFound("board " + id + " doesn't exist"))
      case Some(board) if board.hasWinner =>
        Future.successful(BadRequest("game is already won"))
      case Some(board) if board.currentPlayer != playerId =>
        Future.successful(BadRequest("out of turn"))
      case Some(board) if !board.awaitingEndTurn =>
        Future.successful(BadRequest("turn is not awaiting end"))
      case Some(board) =>
        val stored = board.finishTurn().withNextState
        boards.insertBoard(stored).map(_ => Ok(Json.toJson(stored)))
    }
  }

  def getRolls(id: String): Action[AnyContent] = Action.async { _ =>
    boards.currentRolls(id).map {
      case Some(rolls) => Ok(Json.toJson(rolls))
      case None => NotFound(Json.obj("error" -> "no rolls found"))
    }
  }

  def getMoves(id: String, playerId: Int): Action[AnyContent] = Action.async { implicit request =>
    (boards.currentBoard(id) zip boards.currentRolls(id)).flatMap {
      case (Some(board), _) if board.hasWinner =>
        Future.successful(BadRequest("game is already won"))
      case (Some(board), Some(rolls)) if rolls.turnIndex == board.turnIndex =>
        if (board.awaitingEndTurn) {
          Future.successful(BadRequest("turn is awaiting end"))
        } else if (board.currentPlayer != playerId) {
          Future.successful(BadRequest("out of turn"))
        } else {
          Future.successful(Ok(Json.toJson(board.possibleTurnOptions(playerId, rolls.diceRolls))))
        }
      case (Some(board), _) if board.awaitingEndTurn =>
        Future.successful(BadRequest("turn is awaiting end"))
      case (Some(_), _) => Future.successful(BadRequest("no rolls found"))
      case (None, _) => Future.successful(NotFound("board " + id + " doesn't exist"))
    }.recover {
      case e: Throwable => InternalServerError(Json.obj("error" -> e.getMessage))
    }
  }

  def getBoard(id: String, turnIndex: Int): Action[AnyContent] = Action.async { _ =>
    boards.boardAtTurn(id, turnIndex).map {
      case Some(b) => Ok(Json.toJson(b))
      case None => NotFound("board " + id + " at turn " + turnIndex + " not found")
    }
  }

  def getBoards(id: String): Action[AnyContent] = Action.async { _ =>
    boards.allBoards(id).map(bs => Ok(Json.toJson(bs)))
  }

  def dropBoard(id: String): Action[AnyContent] = Action.async { _ =>
    boards.dropGame(id).map(_ => NoContent)
  }

  // --- views / misc ---------------------------------------------------------

  def index(gameId: String, playerId: Int): Action[AnyContent] = Action {
    Ok(views.html.banandamonium(gameId, playerId, environment.mode == Mode.Dev, buildId))
  }

  def loginView: Action[AnyContent] = Action { Ok("under construction") }

  def createBoardView(playerId: Int): Action[AnyContent] = Action { Ok("under construction") }

  def healthcheck: Action[AnyContent] = Action { Ok("SUCCESS") }
}
