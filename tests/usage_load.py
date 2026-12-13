"""Only local, ephemeral, generated equipment. Run after npm run build."""
import asyncio,json,os,socket,sqlite3,subprocess,tempfile,time
from pathlib import Path
import aiohttp
from room_voice_browser import BASE,EMAIL,PORT,ROOM_PROFILE,SECRET,login

def cookie(name,claims):
    class Fake:
        def add_cookies(self,values):
            self.value=values[0]["value"]
    jar=Fake()
    login(jar,name,claims)
    return {"Cookie":name+"="+jar.value}

DEVICES=100
METRICS=["call","heard","stay","food","fun"]*4

async def run(read_only=False):
    owner=cookie("nubo_admin_session",dict(email=EMAIL,sub="owner"))
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20),connector=aiohttp.TCPConnector(limit=50)) as session:
        async def snapshot():
            async with session.get(BASE+"/api/admin/usage",headers=owner) as r:
                assert r.status==200,r.status
                return await r.json()
        async def writer(n):
            h=cookie("nubo_guest_device",dict(id="load-device-"+str(n),room=str(201+n)))
            h.update({"Origin":BASE,"X-Nubo-Web-App":"1","X-Nubo-Phase":"idle"})
            async with session.get(BASE+"/api/guest-config",headers=h) as r:
                assert r.status==200
                h["X-Nubo-Stats"]=r.headers["X-Nubo-Stats"]
            for i in [*range(len(METRICS)),2,4]:
                async with session.post(BASE+"/api/voice-usage",headers=h,json=dict(event=f"{i:032x}",metric=METRICS[i])) as r:
                    assert r.status==204,(n,r.status)
        if not read_only:
            assert not (await snapshot())["days"]
            start=time.monotonic()
            jobs=asyncio.gather(*(writer(n) for n in range(DEVICES)))
            polls=0
            while not jobs.done():
                await asyncio.sleep(.25)
                await snapshot()
                polls+=1
            await jobs
            print(f"{DEVICES} devices, {DEVICES*len(METRICS)} events + {2*DEVICES} duplicate requests, {polls} dashboard reads in {time.monotonic()-start:.2f}s",flush=True)
        snap=await snapshot()
        assert len(snap["days"])==len(snap["devices"])==DEVICES
        for row in snap["days"]:
            assert row["counts"]=={k:METRICS.count(k) for k in set(METRICS)}
            assert sum(row["hourly"])==12
        assert len(set(row["room"] for row in snap["days"]))==DEVICES
        print("PASS", "after restart" if read_only else "before restart",snap["health"]["usedMB"],"MB")

if __name__=="__main__":
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        (root/"nubo-room-profiles.json").write_text(json.dumps({"rooms":[{**ROOM_PROFILE,"roomNumber":str(201+i)} for i in range(DEVICES)]}))
        env={**os.environ,"NUBO_ADMIN_SESSION_SECRET":SECRET,"NUBO_ADMIN_GOOGLE_EMAIL":EMAIL,
             "GOOGLE_CLIENT_ID":"fake","GOOGLE_CLIENT_SECRET":"fake","NUBO_PUBLIC_URL":BASE,"NUBO_DATA_DIR":tmp}
        for restart in (False,True):
            proc=subprocess.Popen(["node","node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p",str(PORT)],env=env,stdout=subprocess.DEVNULL)
            try:
                for _ in range(160):
                    with socket.socket() as c:
                        if not c.connect_ex(("127.0.0.1",PORT)): break
                    time.sleep(.05)
                asyncio.run(run(restart))
            finally:
                proc.terminate()
                proc.wait()
        with sqlite3.connect(root/"nubo-usage-v2.sqlite") as db:
            assert db.execute("PRAGMA integrity_check").fetchone()==("ok",)
            print("PASS SQLite integrity check")
