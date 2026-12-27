import { test } from "node:test";
import assert from "node:assert/strict";
import { readApkChecksum, selectApkRelease } from "../src/domain/apkRelease.ts";

const name = "tenisshore-1.10.0-arm-universal.apk";
const url = `https://github.com/glambert590/tenisshore/releases/download/v1.10.0/${name}`;
const sha = "a1".repeat(32);
const apk = { name, size: 75000000, browser_download_url: url };
const checksum = { name: name + ".sha256", browser_download_url: url + ".sha256", size: 102 };

test("selects the published universal Android package with its exact version and SHA-256", () => {
  const release = { tag_name: "v1.10.0", assets: [
    { ...apk, name: "tenisshore-1.10.0-preview.apk" },
    { ...apk, digest: `sha256:${sha.toUpperCase()}` },
    checksum,
  ] };
  assert.deepEqual(selectApkRelease(release, "1.9.2"), {
    version: "1.10.0", name, size: apk.size, url, checksumUrl: checksum.browser_download_url, expectedHash: sha,
  });
  assert.equal(selectApkRelease(release, "1.10.0"), undefined);
  assert.equal(selectApkRelease(release, "2.0.0"), undefined);
  assert.equal(selectApkRelease({ ...release, tag_name: "v2.0.0-beta" }, "1.9.2"), undefined);
});

test("requires integrity data and rejects other repositories and mismatched APK names", () => {
  assert.throws(() => selectApkRelease({ tag_name: "v1.10.0", assets: [apk] }, "1.9.2"), /verificación/);
  const source = { ...apk, browser_download_url: url.replace("glambert590", "someone-else"), digest: `sha256:${sha}` };
  assert.throws(() => selectApkRelease({ tag_name: "v1.10.0", assets: [source, checksum] }, "1.9.2"), /compatible/);
  assert.equal(selectApkRelease({ tag_name: "v1.10.0", assets: [apk, checksum] }, "1.9.2")?.checksumUrl, url + ".sha256");
  assert.equal(readApkChecksum(`${sha.toUpperCase()}  ${name}\n`, name), sha);
  assert.throws(() => readApkChecksum(`${sha}  otro.apk\n`, name), /no corresponde/);
});
