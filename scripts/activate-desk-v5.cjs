// This explicitly scoped release action runs only once on the target volume.
// Subsequent staff changes, including disabling wake, survive redeploys.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");

function activateDeskV5() {
  if (!process.env.NUBO_DESK_V5_KEY) return;
  const dir = process.env.NUBO_DATA_DIR || path.join(process.cwd(), "data");
  const marker = path.join(dir, "nubo-desk-face-auto-wake.enabled");
  const delay = path.join(dir,"nubo-desk-absence-seconds.json");
  const migration = path.join(dir,"nubo-desk-v5-182.json");
  const settings = path.join(dir,"nubo-web-voice.json");
  function seconds() {
    if (!fs.existsSync(delay)) return 6;
    const value = JSON.parse(fs.readFileSync(delay,"utf8"));
    return Number.isInteger(value) && value >= 3 && value <= 15 ? value : 6;
  }
  try {
    const buf = fs.readFileSync(path.join(process.cwd(),"assets","desk-v5.sealed"));
    const aes = crypto.createDecipheriv("aes-256-gcm",Buffer.from(process.env.NUBO_DESK_V5_KEY,"hex"),buf.subarray(0,12));
    aes.setAAD(Buffer.from("ainubo/desk-v5/1"));
    aes.setAuthTag(buf.subarray(12,28));
    const source = zlib.gunzipSync(Buffer.concat([aes.update(buf.subarray(28)),aes.final()]));
    if (!source.includes("async function loadRenderer")) throw Error("Invalid V5 package");
    const live = !fs.existsSync(settings) || JSON.parse(fs.readFileSync(settings,"utf8")).settings?.enabled === true;
    if (live && process.env.NUBO_DESK_V5_ROLLOUT === "1.82V" && !fs.existsSync(migration)) {
      fs.mkdirSync(dir,{recursive:true});
      const prior = {wake:fs.existsSync(marker),seconds:seconds()};
      fs.writeFileSync(migration, JSON.stringify(prior), {flag:"wx",mode:0o600});
      if (prior.seconds !== 6) {
        const tmp = delay+"."+crypto.randomUUID();
        fs.writeFileSync(tmp,"6",{flag:"wx",mode:0o600});
        fs.renameSync(tmp,delay);
      }
      if (!prior.wake) fs.writeFileSync(marker,"",{flag:"wx",mode:0o600});
    }
    console.log("[desk-v5] assets=ready live="+live+" wake="+fs.existsSync(marker)+" absence="+seconds()+"s");
  } catch { console.warn("[desk-v5] setup incomplete, check release settings"); }
}
module.exports = activateDeskV5;
