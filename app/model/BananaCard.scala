package model

/**
  * A banana card definition. `text` is the rules text shown on the card face,
  * `monkeyTalk` is the executable DSL effect, `targets` is how many board
  * pieces must be chosen, and `targetFilter` constrains those choices.
  *
  * Cards in the deck or discard have `owner = None`; cards held in a player's
  * hand carry the owning player's seat index.
  */
case class BananaCard(
    id: Int,
    name: String,
    text: String,
    monkeyTalk: String,
    targets: Int = 0,
    targetFilter: String = "none",
    owner: Option[Int] = None,
    allowSamePlaceTargets: Boolean = false)

object BananaCardTargetFilter {
  val None = "none"
  val Own = "own"
  val Any = "any"
  val TwoOwn = "twoOwn"
  val TwoAny = "twoAny"
}