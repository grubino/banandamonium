package model

import play.api.libs.json.{Format, JsResult, JsValue, Json}

/**
 * Created by greg.rubino on 10/7/15.
 */
object JsonFormatters {
  implicit val moveFormat: Format[Move] = Json.format[Move]
  implicit val bananaCardFormat: Format[BananaCard] = Json.format[BananaCard]
  implicit val bananaCardsFormat: Format[BananaCards] = Json.format[BananaCards]
  implicit val monkeyFormat: Format[Monkey] = Json.format[Monkey]
  implicit val placeFormat: Format[Place] = Json.format[Place]
  implicit val boardFormat: Format[Board] = Json.format[Board]
  implicit val diceRollsFormat: Format[DiceRolls] = Json.format[DiceRolls]
  implicit val placeRefFormat: Format[PlaceRef] = Json.format[PlaceRef]
  implicit val moveStepFormat: Format[MoveStep] = Json.format[MoveStep]
  implicit val moveOptionFormat: Format[MoveOption] = Json.format[MoveOption]
  implicit val turnOptionsFormat: Format[TurnOptions] = Json.format[TurnOptions]
  // Hand-written so `turnIndex` stays optional in the JSON the client sends.
  implicit val turnFormat: Format[Turn] = new Format[Turn] {
    override def reads(json: JsValue): JsResult[Turn] = for {
      gameId <- (json \ "gameId").validate[String]
      playerIndex <- (json \ "playerIndex").validate[Int]
      moves <- (json \ "moves").validate[List[Move]]
      bananaCards <- (json \ "bananaCards").validate[List[BananaCard]]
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
