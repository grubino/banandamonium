package model

/**
  * A registered player. `passwordHash` holds a BCrypt hash; `tokens` holds the
  * login tokens issued to this player (used for API authentication).
  */
case class Player(name: String, passwordHash: String, tokens: List[String])
