#!/usr/bin/env python3
"""Recognize one temporary audio file and print only the fields the fish needs.

No credentials. Sends the clip to Shazam's recognition service as part of the
third-party shazamio library; does not read the microphone or other files.
"""
import asyncio
import json
import math
import sys
import wave

import numpy as np



def audio_features(path: str):
    """Very rough acoustic features, not an emotion classifier."""
    try:
        with wave.open(path, "rb") as handle:
            rate = handle.getframerate()
            channels = handle.getnchannels()
            sample_width = handle.getsampwidth()
            count = handle.getnframes()
            raw = handle.readframes(count)
        if sample_width != 2 or rate <= 0 or not raw:
            return None
        samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        if channels > 1:
            samples = samples.reshape(-1, channels).mean(axis=1)
        frame = 1024
        hop = 512
        if len(samples) < frame * 4:
            return None
        frames = np.lib.stride_tricks.sliding_window_view(samples, frame)[::hop]
        envelope = np.sqrt(np.mean(frames * frames, axis=1) + 1e-12)
        mean_rms = float(np.mean(envelope))
        loudness_db = round(20 * math.log10(max(mean_rms, 1e-6)), 1)
        onset = np.maximum(0.0, np.diff(np.log(envelope + 1e-5)))
        onset = onset - float(np.mean(onset))
        frames_per_second = rate / hop
        tempo = None
        beat_strength = None
        if len(onset) > 16:
            corr = np.correlate(onset, onset, "full")[len(onset) - 1:]
            low_lag = max(1, int(round(frames_per_second * 60 / 180)))
            high_lag = min(len(corr) - 1, int(round(frames_per_second * 60 / 50)))
            if high_lag > low_lag:
                window = corr[low_lag:high_lag + 1]
                index = int(np.argmax(window))
                lag = low_lag + index
                if corr[lag] > 0:
                    tempo = round(60 * frames_per_second / lag, 1)
                    beat_strength = round(float(corr[lag] / (corr[0] + 1e-9)), 2)
        spectrum = np.abs(np.fft.rfft(frames[::3] * np.hanning(frame), axis=1))
        freqs = np.fft.rfftfreq(frame, 1 / rate)
        centroids = np.sum(spectrum * freqs, axis=1) / (np.sum(spectrum, axis=1) + 1e-12)
        centroid = round(float(np.median(centroids)), 0)
        energy = "low" if loudness_db < -24 else "high" if loudness_db > -11 else "medium"
        brightness = "warm" if centroid < 1400 else "bright" if centroid > 3200 else "neutral"
        vibe = []
        if tempo is not None:
            vibe.append("偏慢" if tempo < 85 else "偏快" if tempo > 125 else "中速")
        if energy == "low":
            vibe.append("轻柔")
        elif energy == "high":
            vibe.append("响亮")
        if brightness == "warm":
            vibe.append("音色偏暖/暗")
        elif brightness == "bright":
            vibe.append("音色明亮")
        return {
            "durationSeconds": round(len(samples) / rate, 1),
            "loudnessDb": loudness_db,
            "tempoBpm": tempo,
            "beatStrength": beat_strength,
            "spectralCentroidHz": centroid,
            "energy": energy,
            "brightness": brightness,
            "roughVibe": "、".join(vibe) if vibe else "声学特征不足",
        }
    except Exception:
        return None

async def run(path: str):
    features = audio_features(path)
    from shazamio import Shazam

    try:
        output = await asyncio.wait_for(Shazam().recognize(path), timeout=8)
    except Exception as error:  # noqa: BLE001 - report safely, never dump credentials
        return {"ok": False, "status": "failed", "error": str(error)[:160], "features": features}
    track = output.get("track") or {}
    title = track.get("title")
    if not title:
        return {"ok": False, "status": "not-recognized", "features": features}
    sections = track.get("sections") or []
    metadata = {}
    for section in sections:
        for item in (section.get("metadata") or []):
            if isinstance(item, dict) and item.get("title") and item.get("text"):
                metadata[str(item["title"]).lower()] = str(item["text"])[:160]
    genres = track.get("genres") or {}
    return {
        "ok": True,
        "status": "recognized",
        "title": str(title)[:160],
        "artist": str(track.get("subtitle") or "")[:160],
        "genre": str(genres.get("primary") or "")[:80] if isinstance(genres, dict) else "",
        "album": metadata.get("album", ""),
        "released": metadata.get("released", ""),
        "url": str(track.get("url") or "")[:300],
        "features": features,
    }


def main():
    if len(sys.argv) != 2:
        print(json.dumps({"ok": False, "status": "usage", "error": "audio path required"}))
        return
    try:
        result = asyncio.run(run(sys.argv[1]))
    except Exception as error:  # noqa: BLE001
        result = {"ok": False, "status": "failed", "error": str(error)[:160]}
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
