"""Run against a production build with Python Playwright, Chromium and FFmpeg (flite)."""
import argparse
import array
import asyncio
import base64
import io
import json
import math
import os
from pathlib import Path
import socket
import subprocess
import wave
from urllib.parse import urlsplit

from playwright.async_api import async_playwright

QUESTION = "What time is check out?"
ANSWER = "Check out is at eleven A.M."


def speech(text, rate, fmt):
    return subprocess.check_output([
        "ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", f"flite=text='{text}'",
        "-ac", "1", "-ar", str(rate), "-f", fmt, "pipe:1",
    ])


def includes_syllable(source, captured):
    """Find a voiced 30 ms excerpt even if the capture clock shifts by a few samples."""
    size = 480
    if len(source) < size or len(captured) < size:
        return False
    start = max(range(0, len(source) - size + 1, 80),
                key=lambda pos: sum(v * v for v in source[pos:pos + size:8]))
    reference = source[start:start + size:8]
    reference_energy = sum(v * v for v in reference)
    if not reference_energy:
        return False
    for pos in range(len(captured) - size + 1):
        segment = captured[pos:pos + size:8]
        dot = sum(a * b for a, b in zip(reference, segment))
        energy = sum(v * v for v in segment)
        if energy and dot > .8 * math.sqrt(reference_energy * energy):
            return True
    return False


# Identify the welcome by its actual asset URL. Observe samples on the playback
# graph feeding the speaker, so screen text and a local acknowledgement cannot pass.
AUDIO_OBSERVER = """
window.probe = { questions: 0, mics: 0, orbFrames: 0 };
const drawImage = CanvasRenderingContext2D.prototype.drawImage;
CanvasRenderingContext2D.prototype.drawImage = function(...args) {
  const result = drawImage.apply(this, args);
  if (args[0] instanceof ImageBitmap && this.canvas.classList.contains('nubo-kiosk-orb')) {
    probe.orbFrames++;
  }
  return result;
};
const assetNames = new WeakMap();
const originalRead = Response.prototype.arrayBuffer;
Response.prototype.arrayBuffer = async function(...args) {
  const bytes = await originalRead.apply(this, args);
  assetNames.set(bytes, this.url);
  return bytes;
};
const decode = OfflineAudioContext.prototype.decodeAudioData;
OfflineAudioContext.prototype.decodeAudioData = async function(bytes, ...args) {
  const buffer = await decode.call(this, bytes, ...args);
  if (assetNames.get(bytes)?.includes('/nubo-guest-call-ring.mp3')) probe.ring = buffer;
  if (assetNames.get(bytes)?.includes('/nubo-jinxin-welcome-')) probe.welcome = buffer;
  return buffer;
};
navigator.mediaDevices.getUserMedia = async () => {
  probe.mics++;
  const mic = new AudioContext();
  await mic.resume();
  const destination = mic.createMediaStreamDestination();
  probe.speak = () => {
    probe.questions++;
    const source = mic.createBufferSource();
    source.buffer = probe.words;
    source.connect(destination);
    source.onended = () => { probe.finished = performance.now(); };
    source.start();
  };
  return destination.stream;
};
const start = AudioBufferSourceNode.prototype.start;
AudioBufferSourceNode.prototype.start = function(...args) {
  if (this.buffer === probe.ring) {
    this.addEventListener('ended', () => { probe.ringEnd = performance.now(); }, {once: true, capture: true});
  }
  if (this.buffer === probe.welcome) {
    probe.greetingStart = performance.now();
    probe.welcomeSpeaker = this.context;
    this.addEventListener('ended', () => probe.speak(), {once: true});
  }
  return start.apply(this, args);
};
const connect = AudioNode.prototype.connect;
AudioNode.prototype.connect = function(...args) {
  const result = connect.apply(this, args);
  const replyNode = this instanceof AudioWorkletNode ||
    (probe.answerSent && this instanceof AudioBufferSourceNode);
  if (!replyNode || args[0] !== this.context.destination) return result;
  const analyser = this.context.createAnalyser();
  analyser.fftSize = 512;
  connect.call(this, analyser);
  const samples = new Float32Array(analyser.fftSize);
  const interval = setInterval(() => {
    if (!probe.answerSent) return;
    analyser.getFloatTimeDomainData(samples);
    if (!samples.some(sample => Math.abs(sample) > .003)) return;
    probe.heard = performance.now();
    probe.sameSpeaker = this.context === probe.welcomeSpeaker;
    clearInterval(interval);
  }, 10);
  return result;
};
"""


async def verify(browser, origin, drop_first, question_wav, answer_pcm):
    ctx = await browser.new_context(
        permissions=["microphone"], service_workers="block", has_touch=True,
        is_mobile=True, viewport={"width": 1024, "height": 768},
    )
    handlers = set()
    try:
        page = await ctx.new_page()
        await page.add_init_script(AUDIO_OBSERVER)

        async def route(req):
            url = urlsplit(req.request.url)
            if url.hostname != "127.0.0.1":
                return await req.abort()
            if drop_first and url.path == "/audio/nubo-booking-ack-zh.b64":
                return await req.abort()
            if url.path == "/test-question.wav":
                return await req.fulfill(content_type="audio/wav", body=question_wav)
            if url.path == "/api/gemini-token":
                return await req.fulfill(json={"ok": True, "token": "offline", "model": "offline"})
            if url.path.startswith("/api/") or req.request.method != "GET":
                return await req.fulfill(json={"ok": True, "sent": False})
            return await req.continue_()

        await ctx.route("**/*", route)
        sockets = voiced_frames = reminders = 0
        session_prompt = ""
        transcribed = False
        captured = array.array("h")

        async def connect(ws):
            nonlocal sockets
            sockets += 1
            if drop_first and sockets == 1:
                await ws.close(code=1012, reason="Simulated service restart")
                return

            async def received(raw):
                nonlocal voiced_frames, transcribed, reminders, session_prompt
                msg = json.loads(raw)
                if "setup" in msg:
                    session_prompt = msg["setup"]["systemInstruction"]["parts"][0]["text"]
                    await asyncio.sleep(8)
                    await page.evaluate("probe.ready = performance.now()")
                    ws.send(json.dumps({"setupComplete": {}}))
                    return
                frame = msg.get("realtimeInput", {})
                if "audio" in frame:
                    samples = array.array("h")
                    samples.frombytes(base64.b64decode(frame["audio"]["data"]))
                    if not transcribed:
                        captured.extend(samples)
                    if samples and max(samples) > 500:
                        voiced_frames += 1
                if frame.get("audioStreamEnd") and voiced_frames >= 3 and not transcribed:
                    transcribed = True
                    ws.send(json.dumps({"serverContent": {"inputTranscription": {
                        "text": QUESTION, "finished": True, "languageCode": "en",
                    }}}))
                if frame.get("text") and transcribed:
                    reminders += 1
                    if reminders == 1:
                        await page.evaluate("probe.answerSent = true")
                        audio = {"mimeType": "audio/pcm;rate=24000",
                                 "data": base64.b64encode(answer_pcm).decode()}
                        ws.send(json.dumps({"serverContent": {
                            "modelTurn": {"parts": [{"inlineData": audio}]},
                            "outputTranscription": {"text": ANSWER},
                        }}))
                        ws.send(json.dumps({"serverContent": {"turnComplete": True}}))

            def dispatch(raw):
                task = asyncio.create_task(received(raw))
                handlers.add(task)
                task.add_done_callback(handlers.discard)
            ws.on_message(dispatch)

        await page.route_web_socket("**/*", connect)
        await page.goto(origin, wait_until="domcontentloaded")
        await page.evaluate("""async () => {
            const bytes = await (await fetch('/test-question.wav')).arrayBuffer();
            probe.words = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(bytes);
        }""")
        await page.get_by_role("button", name="點我說話", exact=True).first.click()
        await page.wait_for_function("probe.heard && probe.finished", timeout=30000)
        await page.get_by_text(ANSWER, exact=True).first.wait_for(timeout=3000)
        stats = await page.evaluate("""() => ({
          questions: probe.questions, mics: probe.mics, sameSpeaker: probe.sameSpeaker, orbFrames: probe.orbFrames,
          greetingGapMs: Math.round(probe.greetingStart - probe.ringEnd),
          greetingBeforeReady: probe.greetingStart < probe.ready,
          latency: Math.round(probe.heard - probe.finished)
        })""")
        assert sockets == (2 if drop_first else 1) and reminders == 1, (sockets, reminders)
        assert stats["questions"] == stats["mics"] == 1 and stats["sameSpeaker"], stats
        assert stats["orbFrames"] > 1, "tablet orb did not animate off the microphone thread"
        assert 0 <= stats["greetingGapMs"] < 500, stats
        assert stats["greetingBeforeReady"] and 0 < stats["latency"] < 10000, stats
        assert "請問您有訂房嗎？" in session_prompt, "check-in guidance must not depend on local audio"
        assert "房況還需櫃檯確認。" in session_prompt
        assert "再用旅客當下的語言提醒" not in session_prompt
        with wave.open(io.BytesIO(question_wav)) as fixture:
            words = array.array("h", fixture.readframes(fixture.getnframes()))
        # The recognizer must receive both ends of the question even on a busy tablet.
        voiced = [i for i, sample in enumerate(words) if abs(sample) > 600]
        assert voiced, "empty fixture"
        for pos in (voiced[0], max(voiced[0], voiced[-1] - 3200)):
            assert includes_syllable(words[pos:pos + 3200], captured), "dropped part of the question"
        print("First spoken answer", {"retryDuringDial": drop_first, **stats})
    finally:
        for task in handlers:
            task.cancel()
        await asyncio.gather(*handlers, return_exceptions=True)
        await ctx.close()


async def main():
    args = argparse.ArgumentParser()
    args.add_argument("--build", type=Path, default=Path(__file__).resolve().parents[1])
    build = args.parse_args().build
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    question, answer = speech(QUESTION, 16000, "wav"), speech(ANSWER, 24000, "s16le")
    with subprocess.Popen(["node", "node_modules/next/dist/bin/next", "start", "-H",
                           "127.0.0.1", "-p", str(port)], cwd=build,
                          stdout=subprocess.DEVNULL) as server:
        try:
            for _ in range(100):
                with socket.socket() as sock:
                    if not sock.connect_ex(("127.0.0.1", port)):
                        break
                await asyncio.sleep(.05)
            async with async_playwright() as pw:
                browser = await pw.chromium.launch(executable_path=os.getenv("CHROMIUM_EXECUTABLE"))
                for retry in (False, True):
                    await verify(browser, f"http://127.0.0.1:{port}", retry, question, answer)
                await browser.close()
        finally:
            server.terminate()


if __name__ == "__main__":
    asyncio.run(main())
