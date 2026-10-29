# Generated audio fixtures

These files contain generated noise and a sine wave, not music or user audio.
They let conversion tests decode actual MP3/FLAC while checking that extraction
preserves every compressed byte. Tests do not need FFmpeg at runtime.

- `noise.flac`: one second of seeded pink noise, stereo, 44.1 kHz. Its size exceeds the converter's 64 KiB chunk.
- `tone.mp3`: 0.25 seconds of a 440 Hz sine wave, stereo, 44.1 kHz, 128 kbps, without ID3 or Xing headers. The test also prepends a complete ID3v2.3 title tag.

Regenerate from this directory with FFmpeg 6.0:

```sh
ffmpeg -v error -f lavfi -i 'anoisesrc=color=pink:sample_rate=44100:duration=1:seed=42:amplitude=0.3' -ac 2 -c:a flac -compression_level 0 -map_metadata -1 -y noise.flac
ffmpeg -v error -f lavfi -i 'sine=frequency=440:sample_rate=44100:duration=0.25' -ac 2 -c:a libmp3lame -b:a 128k -id3v2_version 0 -write_xing 0 -map_metadata -1 -y tone.mp3
```
