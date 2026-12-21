package model

/** A place on the spiral. */
case class PlaceRef(layer: Int, place: Int)

/**
 * One decision within a turn option. `source` is `None` when the move starts
 * at the player's camp. `die` is set when the step consumes a single die
 * value; sum moves use `None`.
 */
case class MoveStep(source: Option[PlaceRef],
                    target: PlaceRef,
                    monkeyCount: Int,
                    distance: Int,
                    die: Option[Int])

/** A complete legal play of the current roll. `moves` is the payload for POST /move. */
case class MoveOption(moves: List[Move], steps: List[MoveStep])

/** Legal ways for the current player to play the current dice roll. */
case class TurnOptions(dice: List[Int],
                       kind: String,
                       advanceAll: Boolean,
                       options: List[MoveOption])
