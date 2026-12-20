"""Standalone Connect Test Service. No audio capture or playback devices."""
import asyncio
import os
from fractions import Fraction
from pathlib import Path
from urllib.parse import urlsplit

import av
import socketio
from aiortc import (AudioStreamTrack, RTCConfiguration, RTCIceServer,
                    RTCPeerConnection, RTCSessionDescription)
from aiortc.mediastreams import MediaStreamError
from aiortc.sdp import candidate_from_sdp

NS = "/test-service"
RATE = 48000
SAMPLES = 960  # 20 ms of mono signed 16-bit audio


def load_welcome():
    pcm = bytearray()
    resampler = av.AudioResampler(format="s16", layout="mono", rate=RATE)
    with av.open(str(Path(__file__).parent / "audio" / "welcome.mp3")) as source:
        for frame in source.decode(audio=0):
            for part in resampler.resample(frame):
                pcm.extend(bytes(part.planes[0])[:part.samples * 2])
        for part in resampler.resample(None):
            pcm.extend(bytes(part.planes[0])[:part.samples * 2])
    if not pcm or len(pcm) > 60 * RATE * 2:
        raise ValueError("Expected a non-empty welcome.mp3 of at most 60 seconds")
    return bytes(pcm)


class Greeting(AudioStreamTrack):
    def __init__(self, pcm, events):
        super().__init__()
        self.pcm = pcm
        self.events = events
        self.connected = asyncio.Event()
        self.pts = 0

    async def recv(self):
        await self.connected.wait()
        loop = asyncio.get_running_loop()
        if not self.pts:
            self.start = loop.time()
        await asyncio.sleep(self.start + self.pts / RATE - loop.time())
        offset = self.pts * 2
        if offset >= len(self.pcm):
            await asyncio.sleep(1)
            self.events.put_nowait("finished")
            raise MediaStreamError
        frame = av.AudioFrame(format="s16", layout="mono", samples=SAMPLES)
        frame.planes[0].update(self.pcm[offset:offset + SAMPLES * 2].ljust(SAMPLES * 2, b"\0"))
        frame.pts, frame.sample_rate, frame.time_base = self.pts, RATE, Fraction(1, RATE)
        self.pts += SAMPLES
        return frame


async def answer(client, call_id, events, pcm, config):
    pc = RTCPeerConnection(config)
    track = Greeting(pcm, events)
    early = []

    async def emit(name, **values):
        await client.emit("call:" + name, {"callId": call_id, **values}, namespace=NS)

    @pc.on("connectionstatechange")
    def state():
        if pc.connectionState == "connected":
            events.put_nowait("connected")
        elif pc.connectionState in ("failed", "closed"):
            events.put_nowait("failed")

    try:
        await emit("accept")
        async with asyncio.timeout(25) as deadline:
            while True:
                msg = await events.get()
                if msg == "finished":
                    break
                if msg == "failed":
                    raise ConnectionError
                if msg == "connected":
                    if not track.connected.is_set():
                        deadline.reschedule(asyncio.get_running_loop().time() + len(pcm) / (2 * RATE) + 5)
                        track.connected.set()
                        await emit("audio-connected")
                    continue
                if msg.get("description"):
                    sdp = msg["description"]["sdp"]
                    media = [line for line in sdp.splitlines() if line.startswith("m=")]
                    if len(media) != 1 or not media[0].startswith("m=audio "):
                        raise ValueError("Expected one audio channel")
                    pc.addTransceiver(track, direction="sendonly")
                    await pc.setRemoteDescription(RTCSessionDescription(sdp=sdp, type="offer"))
                    for candidate in early:
                        await pc.addIceCandidate(candidate)
                    early.clear()
                    await pc.setLocalDescription(await pc.createAnswer())
                    await emit("signal", description={"type": "answer", "sdp": pc.localDescription.sdp})
                else:
                    data = msg["candidate"]
                    if not data["candidate"]:
                        continue
                    candidate = candidate_from_sdp(data["candidate"].removeprefix("candidate:"))
                    candidate.sdpMid = data.get("sdpMid")
                    candidate.sdpMLineIndex = data.get("sdpMLineIndex")
                    if pc.remoteDescription:
                        await pc.addIceCandidate(candidate)
                    else:
                        early.append(candidate)
    except Exception as exc:
        print("Test call failed:", type(exc).__name__, flush=True)
    finally:
        track.stop()
        await pc.close()


async def main():
    url = os.getenv("CONNECT_SERVER_URL", "http://127.0.0.1:3002")
    origin = urlsplit(url)
    local = origin.hostname in ("localhost", "127.0.0.1", "::1")
    if origin.scheme != "https" and not (local and origin.scheme == "http"):
        raise SystemExit("Only HTTPS or loopback HTTP is allowed")
    token = os.environ.get("CONNECT_BOT_TOKEN", "")
    if len(token) < 32:
        raise SystemExit("Set CONNECT_BOT_TOKEN to a random secret of at least 32 characters")
    pcm = load_welcome()
    config = RTCConfiguration(iceServers=[] if local else [RTCIceServer("stun:stun.l.google.com:19302")])
    client = socketio.AsyncClient()
    calls = {}

    @client.on("connect", namespace=NS)
    async def ready():
        print("Connect Test Service ready", flush=True)

    @client.on("call:incoming", namespace=NS)
    async def incoming(data):
        call_id = data["callId"]
        if call_id in calls:
            return
        events = asyncio.Queue()

        async def run():
            try:
                await answer(client, call_id, events, pcm, config)
            finally:
                if calls.pop(call_id, None) and NS in client.namespaces:
                    await client.emit("call:hangup", {"callId": call_id}, namespace=NS)

        calls[call_id] = (asyncio.create_task(run()), events)

    @client.on("call:signal", namespace=NS)
    async def signal(data):
        current = calls.get(data["callId"])
        if current:
            current[1].put_nowait(data)

    @client.on("call:ended", namespace=NS)
    async def ended(data):
        current = calls.pop(data["callId"], None)
        if current:
            current[0].cancel()
            await asyncio.gather(current[0], return_exceptions=True)

    @client.on("disconnect", namespace=NS)
    async def disconnected(*_):
        tasks = [task for task, _ in calls.values()]
        calls.clear()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    try:
        await client.connect(url, auth={"token": token}, namespaces=[NS], transports=["websocket"])
        await client.wait()
    finally:
        await disconnected()
        await client.shutdown()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
