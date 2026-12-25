package agent

/**
  * Tunable search and heuristic weights. Units are path-progress ratios
  * (roughly 1 / startDistance per single step), so action costs are deliberately
  * small enough not to outweigh useful board improvements.
  */
case class AgentWeights(
    advance: Double = 1.0,
    leadAdvance: Double = 0.30,
    summitControl: Double = 18.0,
    nearSummit: Double = 2.2,
    opponentAdvance: Double = 0.85,
    opponentLeadThreat: Double = 0.55,
    opponentSummitControl: Double = 20.0,
    opponentNearSummit: Double = 2.6,
    stomp: Double = 1.25,
    campPenalty: Double = 0.025,
    stackBonus: Double = 0.03,
    vulnerability: Double = 0.02,
    ownCard: Double = 0.35,
    opponentCard: Double = 0.22,
    extraTurn: Double = 1.0
)

case class AgentConfig(
    maxExpansions: Int = 1200,
    maxDepth: Int = 14,
    timeBudgetMs: Long = 350L,
    maxCardTargetsPerCard: Int = 80,
    actionCost: Double = 0.002,
    weights: AgentWeights = AgentWeights()
)

object AgentConfig {
  val default: AgentConfig = AgentConfig()
  val fast: AgentConfig = AgentConfig(maxExpansions = 350, maxDepth = 10, timeBudgetMs = 150L)
}
