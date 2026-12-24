package model

import scala.util.Random

/**
  * Starter banana deck. Card effects are authored in MonkeyTalk so every
  * card goes through the same parser and rules engine as the rest of the
  * board actions. Names/text/target metadata drive the card face UI.
  */
object BananaDeck {

  // Switcheroo and Monkey See each appear once in the deck; every other card
  // has a second copy with its own unique id. Raising the deck size keeps the
  // swap cards (which can chain extra draws) less frequent without removing
  // them from play.
  private val rareCardIds: Set[Int] = Set(6, 7)

  private val baseCards: List[BananaCard] = List(
    BananaCard(
      id = 1,
      name = "Banana Boost",
      text = "Move one of your monkeys 3 spaces forward.",
      monkeyTalk = "move (your:targetLayer:targetPlace:1, 3)",
      targets = 1,
      targetFilter = BananaCardTargetFilter.Own),
    BananaCard(
      id = 2,
      name = "Quick Step",
      text = "Move one of your monkeys 1 space forward.",
      monkeyTalk = "move (your:targetLayer:targetPlace:1, 1)",
      targets = 1,
      targetFilter = BananaCardTargetFilter.Own),
    BananaCard(
      id = 3,
      name = "Big Leap",
      text = "Move one of your monkeys 5 spaces forward.",
      monkeyTalk = "move (your:targetLayer:targetPlace:1, 5)",
      targets = 1,
      targetFilter = BananaCardTargetFilter.Own),
    BananaCard(
      id = 4,
      name = "Updraft",
      text = "Slide one of your monkeys up to the next layer.",
      monkeyTalk = "slide targetPlayer:targetLayer:targetPlace:1 up",
      targets = 1,
      targetFilter = BananaCardTargetFilter.Own),
    BananaCard(
      id = 5,
      name = "Banana Peel",
      text = "Slide any one monkey down to the layer below.",
      monkeyTalk = "slide targetPlayer:targetLayer:targetPlace:1 down",
      targets = 1,
      targetFilter = BananaCardTargetFilter.Any),
    BananaCard(
      id = 6,
      name = "Switcheroo",
      text = "Swap the places of any two monkeys.",
      monkeyTalk = "swap targetPlayer:targetLayer:targetPlace:1 with otherPlayer:otherLayer:otherPlace:1",
      targets = 2,
      targetFilter = BananaCardTargetFilter.TwoAny),
    BananaCard(
      id = 7,
      name = "Monkey See",
      text = "Swap two of your own monkeys.",
      monkeyTalk = "swap targetPlayer:targetLayer:targetPlace:1 with otherPlayer:otherLayer:otherPlace:1",
      targets = 2,
      targetFilter = BananaCardTargetFilter.TwoOwn),
    BananaCard(
      id = 8,
      name = "Stampede",
      text = "Move every one of your monkeys on the mountain 1 space forward.",
      monkeyTalk = "move (your:*:*:1, 1)",
      targets = 0,
      targetFilter = BananaCardTargetFilter.None),
    BananaCard(
      id = 9,
      name = "Trail Mix",
      text = "Move every one of your monkeys on the mountain 2 spaces forward.",
      monkeyTalk = "move (your:*:*:1, 2)",
      targets = 0,
      targetFilter = BananaCardTargetFilter.None),
    BananaCard(
      id = 10,
      name = "Second Wind",
      text = "Move one of your monkeys 2 spaces forward, then roll again.",
      monkeyTalk = "move (your:targetLayer:targetPlace:1, 2); roll again",
      targets = 1,
      targetFilter = BananaCardTargetFilter.Own),
    BananaCard(
      id = 11,
      name = "Lucky Banana",
      text = "Roll again after this turn.",
      monkeyTalk = "roll again",
      targets = 0,
      targetFilter = BananaCardTargetFilter.None),
    BananaCard(
      id = 12,
      name = "Bunch Up",
      text = "Move two of your monkeys 2 spaces forward.",
      monkeyTalk = "move (your:targetLayer:targetPlace:1, 2), (your:otherLayer:otherPlace:1, 2)",
      targets = 2,
      targetFilter = BananaCardTargetFilter.TwoOwn,
      allowSamePlaceTargets = true)
  )

  private val commonCopies: List[BananaCard] =
    baseCards.filterNot(card => rareCardIds.contains(card.id)).zipWithIndex.map {
      case (card, index) => card.copy(id = baseCards.length + 1 + index, owner = None)
    }

  val cards: List[BananaCard] = baseCards ++ commonCopies

  def shuffled(random: Random = new Random): List[BananaCard] =
    random.shuffle(cards).map(_.copy(owner = None))
}
