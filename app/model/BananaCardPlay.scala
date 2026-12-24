package model

/**
  * A card played from hand. `targets` are the `monkeyId`s selected on the
  * board, in target order (first target, then second target for two-target
  * cards). The server resolves them against the current board and validates
  * them against the card definition.
  */
case class BananaCardPlay(cardId: Int, targets: List[Int] = Nil)
