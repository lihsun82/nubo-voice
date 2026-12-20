// Shared by live calls and the isolated voice lab. Only the saved, validated
// controls belong here. Never interpolate a guest transcript into instructions.
export const CURVES = { arch:"先升後降", rise:"逐音上行", fall:"逐音下行", wave:"高低交替", free:"自由發揮" };
export const SYLLABLES = { mm:"嗯", oo:"嗚", la:"啦" };
export type HumOptions = {enabled:boolean; shape:keyof typeof CURVES; syllable:keyof typeof SYLLABLES; seconds:number};

export function humDirection(hum:HumOptions) {
  return "只用「"+SYLLABLES[hum.syllable]+"」輕哼約 "+hum.seconds+" 秒的原創短旋律，音調"+CURVES[hum.shape]+"，無伴奏，不加解說，不模仿現有歌曲。";
}

export function songDirections(hum?:HumOptions):string[] {
  if (!hum?.enabled) return [];
  const syllables=Math.max(2,hum.seconds*2);
  return [
    "本館提供即興短歌。旅客請你唱或哼時，用對方的語言直接回應，不委派、不點播。只問「你會唱歌嗎」就簡答「我可以試唱一小段原創小曲。」等對方邀請。",
    "「唱首歌給我聽」「可以唱一段嗎」「唱歌」「sing me a song」「歌って」或旅客剛答應聽你唱，直接清唱一句原創短歌。用旅客的語言和主題，約 "+hum.seconds+" 秒，音調"+CURVES[hum.shape]+"，只唱約 "+syllables+" 個音節，音符有高低和節奏。無主題可唱「月光搖，星星笑」。唱出旋律，避免朗讀或先解說。演唱後「再唱一首」就換新詞新曲。",
    "明確要你「哼一段」或唱無詞旋律時，"+humDirection(hum)+"若帶詞演唱有困難，可改哼原創旋律。指定你唱既有作品時不模仿原曲，簡短詢問是否願意改聽原創。",
    "唱或哼完這一句就安靜等候，不加第二句、追問或解說。迎賓、轉述、否定、討論唱歌都不主動唱。旅客插話立刻停，說「別唱了」就不續唱。播放音樂、點歌、下一首依原有播放權限和流程處理。"
  ];
}

export function songHandoff(hum?:HumOptions):string[] {
  return hum?.enabled ? [
    "請 NUBO 唱歌、哼曲、再唱一首或詢問演唱能力時，告知語音端依即興演唱規則直接回應。這部分無需工具，不叫用播放器，不以缺少工具判定不能唱。另有明確點播或其他需求仍按原規則處理。"
  ] : [];
}
