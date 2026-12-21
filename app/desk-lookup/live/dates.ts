export const taipeiDate=(now=Date.now())=>new Date(now+8*3600000).toISOString().slice(0,10);
export const taipeiClock=(now=Date.now())=>new Date(now+8*3600000).toISOString().slice(11,19);
export const unavailable={ok:false,inventoryConfirmed:false,speechText:"目前無法確認即時房況，請稍後再查。"};
export const superseded={ok:false,inventoryConfirmed:false,superseded:true};
