// OpenCC s2tw converts characters with phrase context, without replacing
// vocabulary (s2twp). Keep the hotel's existing spelling for 台中 and 台灣.
import {ConverterBuilder} from "opencc-js/core";
import * as cn2t from "opencc-js/preset/cn2t";
const convert=ConverterBuilder(cn2t)({from:"cn",to:"tw"});
export function toTraditional(text:string){
  return convert(text).replace(/臺(?=中|灣|北|南|東)/gu,"台");
}
