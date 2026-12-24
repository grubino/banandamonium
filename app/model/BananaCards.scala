package model

import scala.util.Random

/**
  * The deck, the cards currently held in players' hands, and the discard pile.
  *
  * `active` is the union of all player hands: each held card has `owner` set
  * to its holder's seat index. Deck and discard cards have `owner = None`.
  * Cards are awarded immediately when earned and may not exceed
  * [[BananaCards.HandLimit]] cards in any player's hand.
  */
case class BananaCards(deck: List[BananaCard], active: List[BananaCard], discard: List[BananaCard]) {

  def hand(playerId: Int): List[BananaCard] =
    active.filter(_.owner.contains(playerId))

  def handSize(playerId: Int): Int = hand(playerId).length

  /** Remove a card from a player's hand without putting it in the discard pile yet. */
  def removeFromHand(playerId: Int, cardId: Int): Option[(BananaCard, BananaCards)] =
    active.find(card => card.owner.contains(playerId) && card.id == cardId).map { card =>
      val played = card.copy(owner = None)
      val nextActive = active.filterNot(c => c.owner.contains(playerId) && c.id == cardId)
      (played, copy(active = nextActive))
    }

  /** Put an already removed card into the discard pile. */
  def discardCard(card: BananaCard): BananaCards =
    copy(discard = discard :+ card.copy(owner = None))

  /** Remove a card from a player's hand and put it in the discard pile. */
  def takeFromHand(playerId: Int, cardId: Int): Option[(BananaCard, BananaCards)] =
    removeFromHand(playerId, cardId).map { case (card, next) =>
      (card, next.discardCard(card))
    }

  /**
    * Draw one card for `ownerId`. If the deck is empty the discard pile is
    * shuffled into it. A player at the hand limit still draws the card but it
    * goes straight to the discard pile, so the deck stays finite.
    */
  def award(ownerId: Int, random: Random = new Random): BananaCards = {
    // Games created before the banana-card state was initialized can reach a
    // banana space with an entirely empty card state. Seed a fresh starter
    // deck in that case so the landing still awards a card; a genuinely
    // exhausted game with cards held in hands is left untouched.
    val source =
      if (deck.isEmpty && active.isEmpty && discard.isEmpty)
        copy(deck = BananaDeck.shuffled(random))
      else this
    val (drawn, afterDraw) = source.draw(random)
    drawn match {
      case Some(card) =>
        val plain = card.copy(owner = None)
        if (source.handSize(ownerId) >= BananaCards.HandLimit) {
          afterDraw.copy(discard = afterDraw.discard :+ plain)
        } else {
          afterDraw.copy(active = afterDraw.active :+ plain.copy(owner = Some(ownerId)))
        }
      case None => afterDraw
    }
  }

  def awardAll(ownerIds: List[Int], random: Random = new Random): BananaCards =
    ownerIds.foldLeft(this)((cards, ownerId) => cards.award(ownerId, random))

  private def draw(random: Random): (Option[BananaCard], BananaCards) =
    if (deck.nonEmpty) {
      (Some(deck.head), copy(deck = deck.tail))
    } else if (discard.nonEmpty) {
      val shuffled = random.shuffle(discard)
      (shuffled.headOption, copy(deck = shuffled.drop(1), discard = Nil))
    } else {
      (None, this)
    }
}

object BananaCards {
  val HandLimit = 7

  def initial(deck: List[BananaCard]): BananaCards =
    BananaCards(deck = deck, active = Nil, discard = Nil)
}
