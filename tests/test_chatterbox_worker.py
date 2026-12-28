import array
import io
import os
import sys
import tempfile
import types
import unittest
import wave
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

import chatterbox_worker


class FakeTensor:
    def numel(self):
        return 2

    def detach(self):
        return self

    def cpu(self):
        return self

    def reshape(self, *_):
        return self

    def clamp(self, *_):
        return self

    def mul(self, *_):
        return self

    def to(self, *_):
        return self

    def numpy(self):
        return array.array("h", [0, 1])


class ChatterboxWorkerTests(unittest.TestCase):
    def test_turbo_and_nano_generate_wav_with_the_selected_model(self):
        loads = []
        generated = []

        class FakeEngine:
            sr = 24000

            @classmethod
            def from_pretrained(cls, device, nano):
                loads.append((device, nano))
                return cls()

            def generate(self, text, audio_prompt_path):
                generated.append((text, audio_prompt_path))
                return FakeTensor()

        fake_torch = types.ModuleType("torch")
        fake_torch.cuda = types.SimpleNamespace(is_available=lambda: False)
        fake_torch.inference_mode = nullcontext
        fake_torch.int16 = "int16"
        chatterbox_package = types.ModuleType("chatterbox")
        chatterbox_package.__path__ = []
        chatterbox_turbo = types.ModuleType("chatterbox.tts_turbo")
        chatterbox_turbo.ChatterboxTurboTTS = FakeEngine
        modules = {
            "torch": fake_torch,
            "chatterbox": chatterbox_package,
            "chatterbox.tts_turbo": chatterbox_turbo,
        }
        old_engine = chatterbox_worker._engine
        old_loaded_model = chatterbox_worker._loaded_model
        self.addCleanup(setattr, chatterbox_worker, "_engine", old_engine)
        self.addCleanup(setattr, chatterbox_worker, "_loaded_model", old_loaded_model)
        chatterbox_worker._engine = None
        chatterbox_worker._loaded_model = None

        with tempfile.TemporaryDirectory() as temporary_directory:
            voice_id = "0123456789abcdef0123456789abcdef"
            voice_path = Path(temporary_directory) / (voice_id + ".wav")
            with wave.open(str(voice_path), "wb") as reference:
                reference.setnchannels(1)
                reference.setsampwidth(2)
                reference.setframerate(24000)
                reference.writeframes(b"\0\0" * (24000 * 6))
            with patch.dict(os.environ, {"PLUME_VOICE_DIR": temporary_directory}):
                with patch.dict(sys.modules, modules):
                    for model in ("turbo", "nano"):
                        with self.subTest(model=model):
                            audio = chatterbox_worker.generate_audio("Hello.", voice_id, model)
                            with wave.open(io.BytesIO(audio), "rb") as generated_wav:
                                self.assertEqual(generated_wav.getframerate(), 24000)
                                self.assertEqual(generated_wav.getnframes(), 2)
            self.assertEqual(loads, [("cpu", False), ("cpu", True)])
            self.assertEqual(generated, [("Hello.", str(voice_path)), ("Hello.", str(voice_path))])


if __name__ == "__main__":
    unittest.main()
