package model

/**
 * Created by greg.rubino on 10/7/15.
 *
 * `turnIndex` is optional in the JSON the client sends; the server fills it
 * in when storing the turn so each stored turn has a unique index per game.
 */
case class Turn(gameId: String,
                playerIndex: Int,
                moves: List[Move],
                bananaCards: List[BananaCardPlay],
                turnIndex: Option[Int])
