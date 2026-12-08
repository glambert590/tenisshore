import {
  appendFileSync,
  copyFileSync,
  readFileSync,
  writeFileSync,
  createReadStream,
} from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const version = JSON.parse(
  readFileSync(new URL("../app.json", import.meta.url), "utf8"),
).expo.version;
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version))
  throw new Error("La versión de la app no es válida para nombrar la APK.");
const sourceApk = "android/app/build/outputs/apk/release/app-release.apk";
execFileSync("python3", [fileURLToPath(new URL("./verify_apk_abis.py", import.meta.url)), sourceApk], { stdio: "inherit" });
const artifactName = `tenisshore-${version}-arm-universal`;
const apk = `${artifactName}.apk`;
copyFileSync(sourceApk, apk);
const hash = createHash("sha256");
for await (const chunk of createReadStream(apk)) hash.update(chunk);
writeFileSync(`${apk}.sha256`, `${hash.digest("hex")}  ${apk}\n`);
if (process.env.GITHUB_OUTPUT)
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `artifact_name=${artifactName}\napk_path=${apk}\nchecksum_path=${apk}.sha256\n`,
  );
console.log(`Preparada ${apk}`);
