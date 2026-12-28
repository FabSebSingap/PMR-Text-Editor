import array
import io
import sys
import types
import unittest
import wave
from contextlib import nullcontext
from unittest.mock import patch

import kokoro_worker


class FakeTensor:
    def detach(self):
        return self

    def cpu(self):
        return self

    def reshape(self, *_):
        return self

    def numpy(self):
        return array.array("h", [0, 1])


class KokoroWorkerTests(unittest.TestCase):
    def test_french_preset_generates_wav_and_reuses_model_pipeline(self):
        loaded_models = []
        generated = []

        class FakeModel:
            def to(self, device):
                loaded_models.append(device)
                return self

            def eval(self):
                return self

        class FakePipeline:
            def __init__(self, lang_code, model):
                self.lang_code = lang_code
                self.model = model

            def __call__(self, text, voice, speed, split_pattern):
                generated.append((text, voice, speed, split_pattern))
                return [types.SimpleNamespace(audio=FakeTensor())]

        fake_torch = types.ModuleType("torch")
        fake_torch.cuda = types.SimpleNamespace(is_available=lambda: False)
        fake_torch.inference_mode = nullcontext
        fake_torch.cat = lambda tensors, dim: FakeTensor()
        fake_soundfile = types.ModuleType("soundfile")

        def write_wav(file, samples, sample_rate, format, subtype):
            with wave.open(file, "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(sample_rate)
                wav.writeframes(array.array("h", [0, 1]).tobytes())

        fake_soundfile.write = write_wav
        kokoro_package = types.ModuleType("kokoro")
        kokoro_package.KModel = FakeModel
        kokoro_package.KPipeline = FakePipeline
        modules = {
            "torch": fake_torch,
            "soundfile": fake_soundfile,
            "kokoro": kokoro_package,
        }
        old_model = kokoro_worker._model
        old_pipelines = kokoro_worker._pipelines
        self.addCleanup(setattr, kokoro_worker, "_model", old_model)
        self.addCleanup(setattr, kokoro_worker, "_pipelines", old_pipelines)
        kokoro_worker._model = None
        kokoro_worker._pipelines = {}

        with patch.dict(sys.modules, modules):
            for _ in range(2):
                audio = kokoro_worker.generate_audio("Bonjour.", "ff_siwis")
                with wave.open(io.BytesIO(audio), "rb") as wav:
                    self.assertEqual(wav.getframerate(), 24000)
                    self.assertEqual(wav.getnframes(), 2)
        self.assertEqual(loaded_models, ["cpu"])
        self.assertEqual(
            generated,
            [("Bonjour.", "ff_siwis", 1, r"\n+"), ("Bonjour.", "ff_siwis", 1, r"\n+")],
        )
        self.assertEqual(list(kokoro_worker._pipelines), ["f"])


if __name__ == "__main__":
    unittest.main()
