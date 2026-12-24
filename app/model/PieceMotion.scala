package model

/**
 * A hint attached to a board state describing how a piece should be animated
 * from the previous state to this one. Normal moves follow the trail; `swap`
 * and `slide` transitions move directly between their source and destination
 * instead of walking around the spiral path.
 */
case class PieceMotion(playerId: Int, monkeyId: Int, style: String)

object PieceMotion {
  val Swap = "swap"
  val SlideUp = "slideUp"
  val SlideDown = "slideDown"

  def apply(monkey: Monkey, style: String): PieceMotion =
    PieceMotion(monkey.playerId, monkey.monkeyId, style)
}
