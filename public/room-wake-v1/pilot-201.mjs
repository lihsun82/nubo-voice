// The centre setting keeps the original detector's threshold and boost.
// These are model parameters, not calibrated microphone distances.
const levels = [
  { score: 1.65, threshold: 0.27 },
  { score: 1.85, threshold: 0.20 },
  { score: 2,    threshold: 0.15 },
  { score: 2.15, threshold: 0.115 },
  { score: 2.3,  threshold: 0.085 },
];
export function keywordOptions(matches, level) {
  if (!Number.isInteger(level) || !levels[level-1] || !matches.length) throw Error("Invalid wake policy");
  return { label:"wake", ...levels[level-1], matches:matches.map(tokens=>({tokens})) };
}

// A separate, bounded plausibility check after keyword spotting. Use only local
// token timing and an exact phrase, never partial transcripts or cloud verification.
export function verifyCandidate(result, matches) {
  const {tokens,timestamps,label} = result;
  if (label!=="wake" || !Array.isArray(tokens) || !Array.isArray(timestamps) ||
      timestamps.length !== tokens.length || tokens.length<3) return false;
  if (!matches.some(seq=>seq.length===tokens.length && seq.every((t,i)=>t===tokens[i]))) return false;
  for (let i=0;i<timestamps.length;i++) {
    const dt = i ? timestamps[i]-timestamps[i-1] : 0;
    if (!Number.isFinite(timestamps[i]) || timestamps[i]<0 || dt<0 || dt>0.85) return false;
  }
  const span = timestamps.at(-1) - timestamps[0];
  return span>=0.075 && span<=Math.max(2.8,tokens.length*0.32);
}
