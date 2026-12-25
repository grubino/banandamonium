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

  override def namesForTokens(tokens: List[String]): Future[Map[String, String]] =
    Future.successful {
      val wanted = tokens.toSet
      playersByName.values.flatMap { player =>
        player.tokens.collect { case token if wanted.contains(token) => token -> player.name }
      }.toMap
    }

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

  private def matchesAccount(board: Board, accountId: String, legacyTokens: List[String]): Boolean =
    board.playerAccounts.contains(accountId) || board.playerTokens.exists(legacyTokens.contains)

  override def boardsForAccounts(accountId: String, legacyTokens: List[String]): Future[List[Board]] =
    Future.successful(
      boardStates.filter(b => matchesAccount(b, accountId, legacyTokens))
        .sortBy(_.stateIndex).reverse.toList)

  private def latest(games: List[Board]): List[Board] =
    games.groupBy(_.gameId).values
      .flatMap(_.sortBy(b => (b.stateIndex, b.turnIndex)).lastOption)
      .toList

  override def latestBoardsForTokens(tokens: List[String]): Future[List[Board]] =
    Future.successful(latest(
      boardStates.filter(b => b.playerTokens.exists(tokens.contains)).toList))

  override def latestBoardsForAccounts(accountId: String, legacyTokens: List[String]): Future[List[Board]] =
    Future.successful(latest(
      boardStates.filter(b => matchesAccount(b, accountId, legacyTokens)).toList))

  override def latestBoards(): Future[List[Board]] =
    Future.successful(latest(boardStates.toList))

  override def addPlayerToken(gameId: String, token: String): Future[Unit] =
    Future.successful {
      val now = Some(System.currentTimeMillis())
      for (i <- boardStates.indices if boardStates(i).gameId == gameId) {
        val board = boardStates(i)
        boardStates(i) = board.copy(
          playerTokens = if (board.playerTokens.contains(token)) board.playerTokens else board.playerTokens :+ token,
          updatedAt = now)
      }
    }

  override def setPlayerAccounts(gameId: String, accounts: List[String]): Future[Unit] =
    Future.successful {
      val now = Some(System.currentTimeMillis())
      for (i <- boardStates.indices if boardStates(i).gameId == gameId) {
        boardStates(i) = boardStates(i).copy(playerAccounts = accounts, updatedAt = now)
      }
    }

  override def setAgentSeats(gameId: String, seats: List[Int]): Future[Unit] =
    Future.successful {
      val now = Some(System.currentTimeMillis())
      for (i <- boardStates.indices if boardStates(i).gameId == gameId) {
        boardStates(i) = boardStates(i).copy(agentSeats = seats, updatedAt = now)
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
