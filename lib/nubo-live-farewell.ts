// Only complete guest phrases are commands. Keep questions, quotes, negations
// and requests containing a farewell in the conversation.
export function isLiveFarewell(text: string): boolean {
  if (!text || text.length > 96) return false;
  const phrase = text.normalize("NFKC").toLowerCase()
    .replace(/[\s,.!。，、~…\-]+/gu, "")
    .replace(/没/g, "沒").replace(/见/g, "見").replace(/谢/g, "謝");
  return /^(?:嗯|好|好的|好啦|好喔|好啊|ok)?(?:謝謝你?|thanks?)?(?:那我?|我)?(?:沒事了(?:謝謝你?)?(?:[掰拜]{2}|再見|byebye)?|[掰拜]{2}|再見|byebye)(?:了|囉|喔|啦|哦)?(?:謝謝你?|thanks?)?$/u.test(phrase);
}
