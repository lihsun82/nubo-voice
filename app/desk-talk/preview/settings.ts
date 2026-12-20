import {WEB_DEFAULTS,STUDIO,type WebVoiceSettings} from "./lib/nubo-web-voice";
export const sampleSettings:WebVoiceSettings={
  ...WEB_DEFAULTS,voice:"gleam",studio:{...STUDIO,manner:"relaxed",brand:"syllables",
    hum:{enabled:true,shape:"wave",seconds:4,syllable:"mm"}}
};
