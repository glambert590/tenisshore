import struct
import tempfile
import unittest
import zipfile
from pathlib import Path

from scripts.verify_apk_abis import verify_apk_abis


def elf(abi):
    header = bytearray(64)
    header[:4] = b"\x7fELF"
    header[4] = 1 if abi == "armeabi-v7a" else 2
    header[5] = 1
    struct.pack_into("<H", header, 18, 40 if abi == "armeabi-v7a" else 183)
    return bytes(header)


class ApkArchitectureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.apk = Path(self.temp.name) / "test.apk"

    def write_apk(self, abis, wrong_elf=False, missing_library=False, bundle=True):
        with zipfile.ZipFile(self.apk, "w") as archive:
            if bundle:
                archive.writestr("assets/index.android.bundle", b"synthetic JS fixture")
            for abi in abis:
                archive.writestr(f"lib/{abi}/libreactnative.so", elf("arm64-v8a" if wrong_elf and abi == "armeabi-v7a" else abi))
                if not (missing_library and abi == "armeabi-v7a"):
                    archive.writestr(f"lib/{abi}/libhermes.so", elf(abi))

    def test_arm64_only_cannot_be_delivered_as_universal(self):
        self.write_apk(["arm64-v8a"])
        with self.assertRaisesRegex(ValueError, "armeabi-v7a"):
            verify_apk_abis(self.apk)

    def test_both_real_arm_elf_classes_are_accepted(self):
        self.write_apk(["armeabi-v7a", "arm64-v8a"])
        self.assertEqual(verify_apk_abis(self.apk), {"armeabi-v7a": 2, "arm64-v8a": 2})

    def test_a_64_bit_binary_in_the_32_bit_directory_is_rejected(self):
        self.write_apk(["armeabi-v7a", "arm64-v8a"], wrong_elf=True)
        with self.assertRaisesRegex(ValueError, "ELF"):
            verify_apk_abis(self.apk)

    def test_missing_32_bit_runtime_library_is_rejected(self):
        self.write_apk(["armeabi-v7a", "arm64-v8a"], missing_library=True)
        with self.assertRaisesRegex(ValueError, "libhermes.so"):
            verify_apk_abis(self.apk)

    def test_apk_without_embedded_js_is_rejected(self):
        self.write_apk(["armeabi-v7a", "arm64-v8a"], bundle=False)
        with self.assertRaisesRegex(ValueError, "JavaScript"):
            verify_apk_abis(self.apk)


if __name__ == "__main__":
    unittest.main()
