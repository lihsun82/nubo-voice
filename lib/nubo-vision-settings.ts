export type VisionSettings = {enabled:boolean; sensitivity:"soft"|"normal"|"noisy"; suppress:boolean};
export function isVisionSettings(v:unknown):v is VisionSettings {
  if(!v || typeof v!=="object" || Array.isArray(v))return false;
  const s=v as Record<string,unknown>;
  return Object.keys(s).length===3 && typeof s.enabled==="boolean" && typeof s.suppress==="boolean" &&
    (s.sensitivity==="soft" || s.sensitivity==="normal" || s.sensitivity==="noisy");
}
