package com.pocketchef.demo.domain.engine

import com.pocketchef.demo.domain.model.A2UiComponentNode
import com.pocketchef.demo.domain.model.A2UiPrimitiveType
import com.pocketchef.demo.domain.model.LayoutProposal
import com.pocketchef.demo.domain.model.PrimitiveRenderStatus
import com.pocketchef.demo.domain.model.PrimitiveScoreBreakdown

data class StabilityResolution(
    val selectedPrimitives: List<A2UiPrimitiveType>,
    val updatedBreakdowns: List<PrimitiveScoreBreakdown>,
    val pendingProposal: LayoutProposal?,
    val attentionUsed: Int,
)

object WorkspaceStabilityGuard {
    const val HYSTERESIS_DELTA = 0.12f
    const val MAX_HOME_CARDS = 4
    const val MAX_ATTENTION_BUDGET = 100
    const val MIN_RENDER_THRESHOLD = 0.42f

    fun resolveLayout(
        previousNodes: List<A2UiComponentNode>,
        pinnedTypes: Set<A2UiPrimitiveType>,
        scored: List<PrimitiveScoreBreakdown>,
        autoMorphEnabled: Boolean,
        ephemeralPrimitives: Set<A2UiPrimitiveType> = emptySet(),
    ): StabilityResolution {
        val scoreMap = scored.associateBy { it.primitive }
        val sortedScored = scored.sortedByDescending { it.totalScore }

        if (previousNodes.isEmpty()) {
            val selected = mutableListOf<A2UiPrimitiveType>()
            var weightUsed = 0

            // Always honor pinned cards first
            for (pin in pinnedTypes) {
                if (selected.size < MAX_HOME_CARDS && weightUsed + pin.attentionWeight <= MAX_ATTENTION_BUDGET) {
                    selected += pin
                    weightUsed += pin.attentionWeight
                }
            }

            // Fill remaining capacity by utility score
            for (item in sortedScored) {
                val p = item.primitive
                if (p in selected) continue
                if (item.totalScore < MIN_RENDER_THRESHOLD) continue
                if (selected.size >= MAX_HOME_CARDS) break
                if (weightUsed + p.attentionWeight <= MAX_ATTENTION_BUDGET) {
                    selected += p
                    weightUsed += p.attentionWeight
                }
            }

            // Guarantee at least one card if cold-start scores are low
            if (selected.isEmpty() && sortedScored.isNotEmpty()) {
                val fallback = sortedScored.first().primitive
                selected += fallback
                weightUsed += fallback.attentionWeight
            }

            val ordered = orderPrimitives(selected, scoreMap)
            return StabilityResolution(
                selectedPrimitives = ordered,
                updatedBreakdowns = annotateBreakdowns(sortedScored, ordered.toSet(), pinnedTypes, null, ephemeralPrimitives),
                pendingProposal = null,
                attentionUsed = weightUsed,
            )
        }

        val incumbentList = previousNodes
            .mapNotNull { node -> A2UiPrimitiveType.entries.firstOrNull { it.wireId == node.type } }
            .distinct()
            .toMutableList()

        // Ensure pinned primitives stay present
        for (pin in pinnedTypes) {
            if (pin !in incumbentList) {
                incumbentList.add(pin)
            }
        }

        // In Fluid mode, drop stale unpinned primitives whose score fell well below utility floor
        if (autoMorphEnabled) {
            incumbentList.removeAll { p ->
                p !in pinnedTypes && (scoreMap[p]?.totalScore ?: 0f) < 0.28f
            }
        }

        var working = incumbentList.toMutableList()
        while (working.size > MAX_HOME_CARDS || totalWeight(working) > MAX_ATTENTION_BUDGET) {
            val lowestUnpinned = working.filter { it !in pinnedTypes }.minByOrNull { scoreMap[it]?.totalScore ?: 0f }
                ?: break
            working.remove(lowestUnpinned)
        }

        var proposal: LayoutProposal? = null
        val challengers = sortedScored.filter { it.primitive !in working && it.totalScore >= MIN_RENDER_THRESHOLD }

        for (challenger in challengers) {
            val candidate = challenger.primitive
            val hasRoom = working.size < MAX_HOME_CARDS &&
                totalWeight(working) + candidate.attentionWeight <= MAX_ATTENTION_BUDGET

            if (hasRoom) {
                if (challenger.totalScore >= MIN_RENDER_THRESHOLD + 0.06f) {
                    if (autoMorphEnabled) {
                        if (candidate == A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER) {
                            working.add(0, candidate)
                        } else {
                            working.add(candidate)
                        }
                    } else if (proposal == null) {
                        proposal = LayoutProposal(
                            primitive = candidate,
                            title = "Add ${candidate.displayName}?",
                            rationale = challenger.reason,
                            replacesPrimitive = null,
                        )
                    }
                }
            } else {
                // Find an unpinned incumbent whose removal frees space for this challenger
                val unpinnedSorted = working
                    .filter { it !in pinnedTypes }
                    .sortedBy { scoreMap[it]?.totalScore ?: 0f }

                val victim = unpinnedSorted.firstOrNull { inc ->
                    val afterRemovalWeight = totalWeight(working) - inc.attentionWeight
                    afterRemovalWeight + candidate.attentionWeight <= MAX_ATTENTION_BUDGET
                }

                if (victim != null) {
                    val victimScore = scoreMap[victim]?.totalScore ?: 0f
                    if (challenger.totalScore - victimScore >= HYSTERESIS_DELTA) {
                        if (autoMorphEnabled) {
                            val idx = working.indexOf(victim)
                            if (idx >= 0) working[idx] = candidate else working.add(candidate)
                        } else if (proposal == null) {
                            proposal = LayoutProposal(
                                primitive = candidate,
                                title = "Swap ${victim.displayName} → ${candidate.displayName}?",
                                rationale = challenger.reason,
                                replacesPrimitive = victim,
                            )
                        }
                    }
                }
            }
        }

        // Keep incumbent positions stable unless nodes were explicitly replaced
        val ordered = working.toList()
        val finalWeight = totalWeight(ordered)
        return StabilityResolution(
            selectedPrimitives = ordered,
            updatedBreakdowns = annotateBreakdowns(sortedScored, ordered.toSet(), pinnedTypes, proposal?.primitive, ephemeralPrimitives),
            pendingProposal = proposal,
            attentionUsed = finalWeight,
        )
    }

    private fun orderPrimitives(
        list: List<A2UiPrimitiveType>,
        scoreMap: Map<A2UiPrimitiveType, PrimitiveScoreBreakdown>,
    ): List<A2UiPrimitiveType> = list.sortedWith(
        compareByDescending<A2UiPrimitiveType> { it == A2UiPrimitiveType.TRADEOFF_NUDGE_BANNER }
            .thenByDescending { scoreMap[it]?.totalScore ?: 0f },
    )

    private fun totalWeight(list: List<A2UiPrimitiveType>): Int = list.sumOf { it.attentionWeight }

    private fun annotateBreakdowns(
        sortedScored: List<PrimitiveScoreBreakdown>,
        selected: Set<A2UiPrimitiveType>,
        pinnedTypes: Set<A2UiPrimitiveType>,
        proposed: A2UiPrimitiveType?,
        ephemeralPrimitives: Set<A2UiPrimitiveType>,
    ): List<PrimitiveScoreBreakdown> = sortedScored.map { item ->
        val status = when {
            item.primitive in selected && item.primitive in pinnedTypes -> PrimitiveRenderStatus.RENDERED_PINNED
            item.primitive in selected -> PrimitiveRenderStatus.RENDERED
            item.primitive == proposed -> PrimitiveRenderStatus.SUGGESTED
            item.primitive in ephemeralPrimitives -> PrimitiveRenderStatus.EPHEMERAL
            else -> PrimitiveRenderStatus.HIDDEN
        }
        item.copy(status = status)
    }
}
