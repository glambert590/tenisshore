import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const parts = (version) => version.split(".").map(Number);
const compare = (a, b) => {
  const other = parts(b);
  return parts(a).map((part, i) => part - other[i]).find((difference) => difference !== 0) ?? 0;
};

function github(path, paginate = false) {
  return JSON.parse(execFileSync("gh", ["api", ...(paginate ? ["--paginate", "--slurp"] : []), path], { encoding: "utf8" }));
}

const repo = process.env.GITHUB_REPOSITORY;
const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
const validate = process.argv.includes("--validate");
const pr = validate
  ? event.pull_request
  : github(`repos/${repo}/commits/${process.env.GITHUB_SHA}/pulls`).find(
      (item) => item.base.ref === "main" && item.head.ref === "development" &&
        item.merged_at && item.merge_commit_sha === process.env.GITHUB_SHA,
    );
if (!pr) throw new Error("La publicación debe venir de un PR de development a main.");

const labelVersions = {
  "versión: parche": 2,
  "versión: menor": 1,
  "versión: mayor": 0,
};
const choices = pr.labels.filter(({ name }) => Object.hasOwn(labelVersions, name));
const exact = pr.title.match(/^Publicar Tenisshore (\d+\.\d+\.\d+)$/i)?.[1];
if (choices.length + Number(Boolean(exact)) !== 1)
  throw new Error("Elige una etiqueta de versión o usa el título «Publicar Tenisshore X.Y.Z».");

const releases = github(`repos/${repo}/releases?per_page=100`, true).flat()
  .filter((release) => !release.draft && !release.prerelease);
function latestVersion(entries) {
  return entries.map((release) => release.tag_name.replace(/^v/, ""))
    .filter((version) => stable.test(version)).sort(compare).at(-1) ?? "0.0.0";
}
const latest = latestVersion(releases);
// Keep the same version when a completed build is run again.
const baseline = validate ? latest : latestVersion(releases.filter(
  (release) => release.published_at && release.published_at <= pr.merged_at,
));
let version = exact;
if (!version) {
  const index = labelVersions[choices[0].name];
  const next = parts(baseline);
  next[index]++;
  next.fill(0, index + 1);
  version = next.join(".");
}
if (!stable.test(version) || (validate ? compare(version, latest) <= 0 : compare(version, latest) < 0))
  throw new Error(`La versión ${version} debe superar la última publicación (${latest}).`);

const [major, minor, patch] = parts(version);
if (major > 2099 || minor > 999 || patch > 999)
  throw new Error("La versión no admite un código de Android válido.");
const config = JSON.parse(readFileSync("app.json", "utf8"));
const versionCode = version === "0.1.7"
  ? 8
  : 1000000 + major * 1000000 + minor * 1000 + patch;
if (versionCode > 2100000000) throw new Error("El código de Android supera el máximo.");
if (!validate) {
  config.expo.version = version;
  config.expo.android.versionCode = versionCode;
  writeFileSync("app.json", JSON.stringify(config, null, 2) + "\n");
}
const result = `Versión elegida: ${version} · Android versionCode: ${versionCode}`;
console.log(result);
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, result + "\n", { flag: "a" });
