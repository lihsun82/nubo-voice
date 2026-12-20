import {test} from "node:test";
import assert from "node:assert/strict";
import {CURVES,SYLLABLES,humDirection,songDirections,songHandoff} from "../lib/nubo-live-song.ts";
import {musicShortcut} from "../lib/nubo-room-music-turn.ts";

const live={enabled:true,shape:"wave",syllable:"mm",seconds:4};
test("no opt-in, no new conversation or backend instructions",()=>{
  for (const control of [undefined,{...live,enabled:false}]) {
    assert.deepEqual(songDirections(control),[]);
    assert.deepEqual(songHandoff(control),[]);
  }
});
test("performance and wordless humming share only the selected timing and contour",()=>{
  for (const shape of Object.keys(CURVES)) for (const syllable of Object.keys(SYLLABLES)) for(let seconds=1;seconds<=5;seconds++) {
    const hum={...live,shape,syllable,seconds};
    const prompt=songDirections(hum).join("\n");
    assert.ok(prompt.includes(humDirection(hum)));
    assert.equal(prompt.split("約 "+seconds+" 秒").length,3);
    assert.equal(prompt.split("音調"+CURVES[shape]).length,3);
    assert.equal(prompt.split("只用「"+SYLLABLES[syllable]+"」").length,2);
    assert.ok(prompt.includes("只唱約 "+(seconds*2)+" 個音節"));
    assert.match(prompt,/唱首歌給我聽.*清唱一句原創短歌/);
  }
});
test("capability questions, stop, repeat and explicit playback have separate guidance",()=>{
  const rules=songDirections(live).join("\n");
  assert.match(rules,/你會唱歌嗎.*等對方邀請/);
  assert.match(rules,/再唱一首.*換新詞新曲/);
  assert.match(rules,/唱或哼完這一句就安靜等候/);
  assert.match(rules,/旅客插話立刻停.*別唱了.*不續唱/);
  assert.match(rules,/指定你唱既有作品.*原創/);
  assert.match(songHandoff(live).join(""),/不叫用播放器.*明確點播/);
  for (const phrase of ["唱歌","你會唱歌嗎","可以唱歌給我聽嗎","唱首歌給我聽","再唱一首","哼一段","不要唱歌","別唱了","sing me a song","歌って"]) {
    assert.equal(musicShortcut(phrase),null);
  }
  assert.equal(musicShortcut("下一首"),"next");
  assert.equal(musicShortcut("繼續播放"),"resume");
});
