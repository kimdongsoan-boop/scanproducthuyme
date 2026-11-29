import { DEFAULT_SIMILARITY_THRESHOLD } from "@/lib/constants";
import type { ConfidenceLevel } from "@/types/ai";
import type { MatchedProductFamilyRpc, MeasureType } from "@/types/database";

const CONSENSUS_BONUS_PER_EXTRA_FRAME = 0.015;
const MAX_CONSENSUS_BONUS = 0.045;
const HIGH_CONFIDENCE_MARGIN = 0.08;
const TOP_CANDIDATES_LIMIT = 3;

export interface VotedFamilyResult {
  rank: number;
  family_id: string;
  family_name: string;
  category_id: string;
  thumbnail_url: string | null;
  measure_type: MeasureType;
  score: number;
  voting_frames: number;
  matched_angles_count: number;
  confidence_level: ConfidenceLevel;
}

export interface MultiFrameVotingOutput {
  candidates: VotedFamilyResult[];
  below_threshold: boolean;
  confidence_level: ConfidenceLevel;
  threshold_used: number;
}

export function getSimilarityThreshold(): number {
  const raw = process.env.SIMILARITY_THRESHOLD?.trim();
  if (!raw) {
    return DEFAULT_SIMILARITY_THRESHOLD;
  }
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1) {
    return DEFAULT_SIMILARITY_THRESHOLD;
  }
  return parsed;
}

export function getConfidenceLevel(
  score: number,
  threshold: number
): ConfidenceLevel {
  if (score >= threshold + HIGH_CONFIDENCE_MARGIN) {
    return "high";
  }
  if (score >= threshold) {
    return "medium";
  }
  return "low";
}

interface FamilyVoteAccumulator {
  family_id: string;
  family_name: string;
  category_id: string;
  thumbnail_url: string | null;
  measure_type: MeasureType;
  frameScores: number[];
  meanScore: number | null;
  matchedAnglesCount: number;
}

export function aggregateMultiFrameVotes(
  frameMatches: MatchedProductFamilyRpc[][],
  meanMatches: MatchedProductFamilyRpc[],
  threshold: number
): MultiFrameVotingOutput {
  const accumulator = new Map<string, FamilyVoteAccumulator>();

  const ensureEntry = (row: MatchedProductFamilyRpc): FamilyVoteAccumulator => {
    const existing = accumulator.get(row.family_id);
    if (existing) {
      existing.matchedAnglesCount = Math.max(
        existing.matchedAnglesCount,
        row.matched_angles_count
      );
      return existing;
    }
    const created: FamilyVoteAccumulator = {
      family_id: row.family_id,
      family_name: row.family_name,
      category_id: row.category_id,
      thumbnail_url: row.thumbnail_url,
      measure_type: row.measure_type,
      frameScores: [],
      meanScore: null,
      matchedAnglesCount: row.matched_angles_count,
    };
    accumulator.set(row.family_id, created);
    return created;
  };

  for (const matches of frameMatches) {
    for (const row of matches) {
      const entry = ensureEntry(row);
      entry.frameScores.push(row.max_similarity);
    }
  }

  for (const row of meanMatches) {
    const entry = ensureEntry(row);
    entry.meanScore =
      entry.meanScore === null
        ? row.max_similarity
        : Math.max(entry.meanScore, row.max_similarity);
  }

  const scored = Array.from(accumulator.values()).map((entry) => {
    const votingFrames = entry.frameScores.length;
    const bestFrameScore =
      votingFrames > 0 ? Math.max(...entry.frameScores) : 0;
    const avgFrameScore =
      votingFrames > 0
        ? entry.frameScores.reduce((sum, val) => sum + val, 0) / votingFrames
        : 0;

    let baseScore: number;
    if (entry.meanScore !== null && votingFrames > 0) {
      baseScore =
        0.5 * entry.meanScore + 0.3 * bestFrameScore + 0.2 * avgFrameScore;
    } else if (entry.meanScore !== null) {
      baseScore = entry.meanScore;
    } else {
      baseScore = 0.6 * bestFrameScore + 0.4 * avgFrameScore;
    }

    const consensusBonus =
      votingFrames > 1
        ? Math.min(
            MAX_CONSENSUS_BONUS,
            CONSENSUS_BONUS_PER_EXTRA_FRAME * (votingFrames - 1)
          )
        : 0;

    const finalScore = Math.min(
      1.0,
      Math.max(0.0, Math.round((baseScore + consensusBonus) * 10000) / 10000)
    );

    return {
      family_id: entry.family_id,
      family_name: entry.family_name,
      category_id: entry.category_id,
      thumbnail_url: entry.thumbnail_url,
      measure_type: entry.measure_type,
      score: finalScore,
      voting_frames: votingFrames,
      matched_angles_count: entry.matchedAnglesCount,
      confidence_level: getConfidenceLevel(finalScore, threshold),
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (b.voting_frames !== a.voting_frames) {
      return b.voting_frames - a.voting_frames;
    }
    return b.matched_angles_count - a.matched_angles_count;
  });

  const topCandidates: VotedFamilyResult[] = scored
    .slice(0, TOP_CANDIDATES_LIMIT)
    .map((item, idx) => ({
      rank: idx + 1,
      ...item,
    }));

  const top1Score = topCandidates[0]?.score ?? 0;
  const belowThreshold =
    topCandidates.length === 0 || top1Score < threshold;

  return {
    candidates: topCandidates,
    below_threshold: belowThreshold,
    confidence_level: getConfidenceLevel(top1Score, threshold),
    threshold_used: threshold,
  };
}
