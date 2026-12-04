"""A/B test script for Urdu Google Cloud TTS voices (WaveNet vs Chirp 3 HD).

Synthesizes 3 Urdu test sentences with 4 voices and writes MP3 samples to
`tts-samples/` at the repository root.
"""

from __future__ import annotations

from pathlib import Path

from dotenv import load_dotenv
from google.cloud import texttospeech

VOICES: list[tuple[str, str]] = [
    ("wavenet-a", "ur-IN-Wavenet-A"),
    ("aoede", "ur-IN-Chirp3-HD-Aoede"),
    ("kore", "ur-IN-Chirp3-HD-Kore"),
    ("sulafat", "ur-IN-Chirp3-HD-Sulafat"),
]

SENTENCES: list[tuple[str, str]] = [
    ("s1", "تصدیق کریں، کیا میں یہ انٹری لکھ دوں؟ محفوظ کرنے کے لیے ٹھیک ہے دبائیں۔"),
    ("s2", "بلال لطیف آباد کا بقایا پانچ ہزار روپے ہے۔ چار ہزار دو سو روپے کی نئی انٹری شامل کر دوں؟"),
    ("s3", "آج کا حساب مکمل ہے۔ تیس دن سے زیادہ پرانا بقایا تین ہزار روپے ہے، کیا یاد دہانی بھیج دوں؟"),
]


def main() -> None:
    backend_dir = Path(__file__).resolve().parent
    repo_root = backend_dir.parent
    load_dotenv(backend_dir / ".env")

    out_dir = repo_root / "tts-samples"
    out_dir.mkdir(parents=True, exist_ok=True)

    client = texttospeech.TextToSpeechClient()
    generated_files: list[str] = []
    errors: list[tuple[str, str]] = []

    for slug, voice_name in VOICES:
        lang_code = "-".join(voice_name.split("-")[:2]) if "-" in voice_name else "ur-IN"
        voice_failed = False

        for sentence_id, text in SENTENCES:
            try:
                response = client.synthesize_speech(
                    input=texttospeech.SynthesisInput(text=text[:1200]),
                    voice=texttospeech.VoiceSelectionParams(
                        language_code=lang_code,
                        name=voice_name,
                    ),
                    audio_config=texttospeech.AudioConfig(
                        audio_encoding=texttospeech.AudioEncoding.MP3,
                    ),
                )
            except Exception as exc:
                err_msg = f"{type(exc).__name__}: {exc}"
                print(f"[ERROR] Voice {voice_name} failed on {sentence_id}: {err_msg}")
                errors.append((voice_name, err_msg))
                voice_failed = True
                break

            filename = f"{slug}_{sentence_id}.mp3"
            out_path = out_dir / filename
            out_path.write_bytes(response.audio_content)
            generated_files.append(str(out_path.relative_to(repo_root)))

        if voice_failed:
            continue

    print("\nGenerated files:")
    for path in generated_files:
        print(f"  - {path}")

    if errors:
        print("\nErrors:")
        for voice_name, err_msg in errors:
            print(f"  - {voice_name}: {err_msg}")


if __name__ == "__main__":
    main()
