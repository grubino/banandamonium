import model.{Board, DiceRolls, Player, Turn}
import repositories.{BoardRepository, PlayerRepository}

import scala.collection.mutable
import scala.concurrent.Future

/** In-memory double for PlayerRepository, used by the controller specs. */
class InMemoryPlayerRepository extends PlayerRepository {
  private val playersByName = mutable.Map.empty[String, Player]

  override def create(player: Player): Future[Boolean] =
    if (playersByName.contains(player.name)) Future.successful(false)
    else {
      playersByName += (player.name -> player)
      Future.successful(true)
    }

  override def findByName(name: String): Future[Option[Player]] =
    Future.successful(playersByName.get(name))

  override def findByToken(token: String): Future[Option[Player]] =
    Future.successful(playersByName.values.find(_.tokens.contains(token)))

  override def addToken(name: String, token: String): Future[Unit] =
    Future.successful {
      playersByName.get(name).foreach { player =>
        playersByName += (name -> player.copy(tokens = player.tokens :+ token))
      }
    }
}

/** In-memory double for BoardRepository, used by the controller specs. */
class InMemoryBoardRepository extends BoardRepository {
  private val boardStates = mutable.ListBuffer.empty[Board]
  private val rollStates = mutable.ListBuffer.empty[DiceRolls]
  private val turnStates = mutable.ListBuffer.empty[Turn]

  def turns: List[Turn] = turnStates.toList

  override def currentBoard(gameId: String): Future[Option[Board]] =
    Future.successful(boardStates.filter(_.gameId == gameId).sortBy(_.stateIndex).lastOption)

  override def boardAtTurn(gameId: String, turnIndex: Int): Future[Option[Board]] =
    Future.successful(
      boardStates.filter(b => b.gameId == gameId && b.turnIndex == turnIndex)
        .sortBy(_.stateIndex).lastOption)

  override def allBoards(gameId: String): Future[List[Board]] =
    Future.successful(boardStates.filter(_.gameId == gameId).sortBy(_.stateIndex).reverse.toList)

  override def insertBoard(board: Board): Future[Unit] =
    Future.successful {
      boardStates += board
      ()
    }

  override def boardsForTokens(tokens: List[String]): Future[List[Board]] =
    Future.successful(
      boardStates.filter(b => b.playerTokens.exists(tokens.contains))
        .sortBy(_.stateIndex).reverse.toList)

  override def addPlayerToken(gameId: String, token: String): Future[Unit] =
    Future.successful {
      for (i <- boardStates.indices if boardStates(i).gameId == gameId) {
        val board = boardStates(i)
        if (!board.playerTokens.contains(token)) {
          boardStates(i) = board.copy(playerTokens = board.playerTokens :+ token)
        }
      }
    }

  override def currentRolls(gameId: String): Future[Option[DiceRolls]] =
    Future.successful(rollStates.filter(_.gameId == gameId).sortBy(_.turnIndex).lastOption)

  override def insertRolls(rolls: DiceRolls): Future[Unit] =
    Future.successful {
      rollStates += rolls
      ()
    }

  override def insertTurn(turn: Turn): Future[Unit] =
    Future.successful {
      turnStates += turn
      ()
    }

  override def dropGame(gameId: String): Future[Unit] =
    Future.successful {
      boardStates.filterInPlace(_.gameId != gameId)
      rollStates.filterInPlace(_.gameId != gameId)
      turnStates.filterInPlace(_.gameId != gameId)
    }
}
