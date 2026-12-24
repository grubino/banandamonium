package model

import scala.util.parsing.combinator.RegexParsers

/**
  * Small DSL for describing monkey movement effects.
  *
  * Supported statements (multiple statements are separated by `;` and are
  * applied in order):
  *
  *   move (player:layer:place:count, distance), (...)
  *   slide player:layer:place:count up|down
  *   swap player:layer:place:1 with player:layer:place:1
  *   roll again
  *
  * Symbols are resolved through `sym` plus `"your"` -> the current player.
  * Banana cards bind `targetPlayer/targetLayer/targetPlace` and
  * `otherPlayer/otherLayer/otherPlace` from the selected board pieces.
  *
  * `layer`/`place` may be `*` in a `move` to affect every matching monkey of
  * the player. Wildcard moves skip blocked destinations; concrete targeted
  * moves are strict and fail as a whole if the destination is illegal.
  */
class MonkeyTalk(b: Board, sym: Map[String, Int]) extends RegexParsers {

  val symTable: Map[String, Int] = sym + ("your" -> b.currentPlayer)
  val board = b

  private case class MoveSpec(player: Int,
                              layer: Option[Int],
                              place: Option[Int],
                              count: Int,
                              distance: Int,
                              wildcard: Boolean)

  def monkeyExpr: Parser[Board] =
    rep1sep(monkeyStatement, ";") ^^ { statements =>
      statements.foldLeft(board)((current, statement) => statement(current))
    }

  def monkeyStatement: Parser[Board => Board] =
    rollAgain | moveMonkeys | slideMonkeys | swapMonkeys

  def rollAgain: Parser[Board => Board] =
    """roll again""".r ^^ { _ => (current: Board) => current.withExtraRoll }

  def moveMonkeys: Parser[Board => Board] =
    "move" ~ repsep(monkeyMove, ",") ^^ {
      case _ ~ moveSpecs =>
        (current: Board) => applyMoveSpecs(current, moveSpecs)
    }

  /**
    * Apply move descriptors in order. Adjacent non-wildcard descriptors with
    * the same source and distance are coalesced into one group move, so two
    * selected monkeys moving from the same space to the same destination are
    * checked (and can stomp) together instead of one at a time.
    */
  private def applyMoveSpecs(boardState: Board, specs: List[MoveSpec]): Board =
    specs match {
      case Nil => boardState
      case spec :: rest if spec.wildcard =>
        val moves = boardState.allMovesMatching(spec.player, spec.layer, spec.place, spec.distance)
        applyMoveSpecs(boardState.makePossibleMoves(moves).settleBumps(), rest)
      case spec :: rest =>
        val (sameDestination, remaining) = rest.span { other =>
          !other.wildcard &&
            other.player == spec.player &&
            other.layer == spec.layer &&
            other.place == spec.place &&
            other.distance == spec.distance
        }
        val totalCount = spec.count + sameDestination.map(_.count).sum
        val source = for {
          layerIndex <- spec.layer
          placeIndex <- spec.place
        } yield (layerIndex, placeIndex)
        val moved = boardState.applyGroupMoveStrict(
          spec.player, source, totalCount, spec.distance)
        applyMoveSpecs(moved, remaining)
    }

  def wholeNumber: Parser[Int] = """-?\d+""".r ^^ { _.toInt }

  private def monkeyMove: Parser[MoveSpec] =
    "(" ~ monkeyDescriptor ~ "," ~ wholeNumber ~ ")" ^^ {
      case _ ~ descriptor ~ _ ~ distance ~ _ =>
        val (playerName, layerName, placeName, count) = descriptor
        if (distance <= 0) throw new IllegalArgumentException("MonkeyTalk move distance must be positive")
        if (count <= 0) throw new IllegalArgumentException("MonkeyTalk monkey count must be positive")
        val wildcardLayer = layerName == "*"
        val wildcardPlace = placeName == "*"
        val layer = if (wildcardLayer) None else Some(symbol(layerName))
        val place = if (wildcardPlace) None else Some(symbol(placeName))
        MoveSpec(
          player = symbol(playerName),
          layer = layer,
          place = place,
          count = count,
          distance = distance,
          wildcard = wildcardLayer || wildcardPlace)
    }

  def ident: Parser[String] = """[a-zA-Z_][a-zA-Z0-9_]*""".r

  def monkeyDescriptor: Parser[(String, String, String, Int)] =
    ident ~ ":" ~ (ident | "*") ~ ":" ~ (ident | "*") ~ ":" ~ wholeNumber ^^ {
      case monkeyId ~ _ ~ layerId ~ _ ~ placeId ~ _ ~ count =>
        (monkeyId, layerId, placeId, count)
    }

  private def symbol(name: String): Int =
    symTable.getOrElse(name, throw new IllegalArgumentException(s"unknown MonkeyTalk symbol '$name'"))

  private def concreteDescriptor(descriptor: (String, String, String, Int),
                                 action: String): (Int, Int, Int, Int) = {
    val (playerName, layerName, placeName, count) = descriptor
    if (layerName == "*" || placeName == "*") {
      throw new IllegalArgumentException(s"MonkeyTalk $action does not support wildcard places")
    }
    if (count <= 0) throw new IllegalArgumentException("MonkeyTalk monkey count must be positive")
    (symbol(playerName), symbol(layerName), symbol(placeName), count)
  }

  def slideMonkeys: Parser[Board => Board] =
    "slide" ~ repsep(monkeyDescriptor, ",") ~ ("up" | "down") ^^ {
      case _ ~ descriptors ~ direction =>
        val parsed = descriptors.map(descriptor => concreteDescriptor(descriptor, "slide"))
        (current: Board) =>
          parsed.foldLeft(current) { (boardState, mCoord) =>
            if (direction == "up") boardState.slideMonkeysUp(mCoord)
            else boardState.slideMonkeysDown(mCoord)
          }
    }

  def swapMonkeys: Parser[Board => Board] =
    "swap" ~ monkeyDescriptor ~ "with" ~ monkeyDescriptor ^^ {
      case _ ~ firstDesc ~ _ ~ secondDesc =>
        val first = concreteDescriptor(firstDesc, "swap")
        val second = concreteDescriptor(secondDesc, "swap")
        if (first._4 != 1 || second._4 != 1) {
          throw new IllegalArgumentException("MonkeyTalk swap supports one monkey per side")
        }
        (current: Board) =>
          current.swapMonkeys(
            (first._1, first._2, first._3),
            (second._1, second._2, second._3))
    }

  /** Parse and execute a complete MonkeyTalk program. */
  def execute(code: String): Board = {
    parseAll(monkeyExpr, code) match {
      case Success(result, _) => result
      case failure: NoSuccess =>
        throw new IllegalArgumentException(s"Invalid MonkeyTalk '$code': ${failure.msg}")
    }
  }
}
