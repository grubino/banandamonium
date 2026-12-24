package model

import play.api.libs.json.{Format, JsObject, JsResult, JsValue, Json}

/**
 * Created by greg.rubino on 10/7/15.
 */
object JsonFormatters {
  implicit val moveFormat: Format[Move] = Json.format[Move]
  implicit val bananaCardFormat: Format[BananaCard] =
    Json.using[Json.WithDefaultValues].format[BananaCard]
  implicit val bananaCardsFormat: Format[BananaCards] = Json.format[BananaCards]
  implicit val bananaCardPlayFormat: Format[BananaCardPlay] = Json.format[BananaCardPlay]
  implicit val monkeyFormat: Format[Monkey] = Json.format[Monkey]
  implicit val pieceMotionFormat: Format[PieceMotion] = Json.format[PieceMotion]
  implicit val placeFormat: Format[Place] = Json.format[Place]
  // WithDefaultValues keeps boards stored before the card-state fields were
  // added readable: missing booleans/lists fall back to their case-class
  // defaults instead of failing JSON validation. Seat ownership internals
  // (`playerTokens`, `playerAccounts`) are never serialized to API clients.
  private val baseBoardFormat: Format[Board] =
    Json.using[Json.WithDefaultValues].format[Board]
  implicit val boardFormat: Format[Board] = new Format[Board] {
    override def reads(json: JsValue): JsResult[Board] = baseBoardFormat.reads(json)
    override def writes(board: Board): JsValue =
      baseBoardFormat.writes(board).as[JsObject] - "playerTokens" - "playerAccounts"
  }
  implicit val diceRollsFormat: Format[DiceRolls] = Json.format[DiceRolls]
  implicit val gamePlayerFormat: Format[GamePlayer] = Json.format[GamePlayer]
  implicit val gameSummaryFormat: Format[GameSummary] = Json.format[GameSummary]
  implicit val placeRefFormat: Format[PlaceRef] = Json.format[PlaceRef]
  implicit val moveStepFormat: Format[MoveStep] = Json.format[MoveStep]
  implicit val moveOptionFormat: Format[MoveOption] = Json.format[MoveOption]
  implicit val turnOptionsFormat: Format[TurnOptions] =
    Json.using[Json.WithDefaultValues].format[TurnOptions]
  // Hand-written so `turnIndex` stays optional in the JSON the client sends.
  implicit val turnFormat: Format[Turn] = new Format[Turn] {
    override def reads(json: JsValue): JsResult[Turn] = for {
      gameId <- (json \ "gameId").validate[String]
      playerIndex <- (json \ "playerIndex").validate[Int]
      moves <- (json \ "moves").validate[List[Move]]
      bananaCards <- (json \ "bananaCards").validate[List[BananaCardPlay]]
      turnIndex <- (json \ "turnIndex").validateOpt[Int]
    } yield Turn(gameId, playerIndex, moves, bananaCards, turnIndex)

    override def writes(turn: Turn): JsValue = Json.obj(
      "gameId" -> turn.gameId,
      "playerIndex" -> turn.playerIndex,
      "moves" -> Json.toJson(turn.moves),
      "bananaCards" -> Json.toJson(turn.bananaCards)
    ) ++ turn.turnIndex.fold(Json.obj())(index => Json.obj("turnIndex" -> index))
  }
}
