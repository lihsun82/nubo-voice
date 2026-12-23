// From repo root: node scripts/check-desk-welcome.mjs
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync('public/nubo-live-opening-v22.js','utf8');
for (const sampleRate of [16000,44100,48000]){
 let Processor;
 runInNewContext(source,{AudioWorkletProcessor:class{port={}},sampleRate,registerProcessor(name,c){Processor=c}});
 for(const deskWake of [true,false])for(const ms of [0,40,90,105,150,205,280,400]){
  const unit=new Processor({processorOptions:{deskWake}});
  const messages=[];
  unit.port.postMessage=m=>messages.push(m);
  const signal=data=>unit.port.onmessage({data});
  const render=x=>{const block=new Float32Array(128);assert.equal(unit.process([[new Float32Array(128).fill(x)]],[[block]]),true);return block[0]};
  signal('arm');
  const n=Math.floor(ms/1000*sampleRate/128);
  for(let i=0;i<n;i++)assert.equal(render(.05),0);
  for(let i=0;i<25;i++)assert.equal(render(0),0);
  assert.equal(messages.includes('speech'),ms>(deskWake?240:75));
  assert.equal(messages.includes('candidate'),deskWake&&ms>75);
  signal('ready');
  let forwarded=0;
  for(let i=0;i<n+100;i++)if(render(0)>.01)forwarded++;
  assert.equal(forwarded,n,'do not clip early input');
  signal('stop');assert.equal(unit.process([],[]),false);
 }
}
console.log('48/48 buffer, cue and cleanup checks passed');
