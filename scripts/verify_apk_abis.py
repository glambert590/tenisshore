import json
import sys
import zipfile


EXPECTED_ABIS = {"armeabi-v7a": (1, 40), "arm64-v8a": (2, 183)}


def verify_apk_abis(apk):
    """Check both ARM runtimes and the actual ELF headers, without extracting."""
    with zipfile.ZipFile(apk) as archive:
        names = set(archive.namelist())
        if "assets/index.android.bundle" not in names:
            raise ValueError("Falta el JavaScript integrado para uso sin servidor.")
        libraries = {}
        for abi, (elf_class, machine) in EXPECTED_ABIS.items():
            prefix = f"lib/{abi}/"
            paths = sorted(name for name in names if name.startswith(prefix) and name.endswith(".so"))
            if f"{prefix}libreactnative.so" not in paths:
                raise ValueError(f"Falta el runtime React Native para {abi}.")
            for path in paths:
                with archive.open(path) as stream:
                    header = stream.read(20)
                if (len(header) < 20 or header[:4] != b"\x7fELF" or header[4] != elf_class
                        or header[5] != 1 or int.from_bytes(header[18:20], "little") != machine):
                    raise ValueError(f"ELF incompatible con {abi}: {path}")
            libraries[abi] = {path[len(prefix):] for path in paths}
        missing = libraries["arm64-v8a"] - libraries["armeabi-v7a"]
        if missing:
            raise ValueError("Bibliotecas sin versión armeabi-v7a: " + ", ".join(sorted(missing)))
        return {abi: len(paths) for abi, paths in libraries.items()}


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError("Uso: verify_apk_abis.py ruta.apk")
        print("Arquitecturas verificadas: " + json.dumps(verify_apk_abis(sys.argv[1])))
    except (ValueError, OSError, zipfile.BadZipFile) as error:
        print(f"APK incompatible: {error}", file=sys.stderr)
        sys.exit(1)
