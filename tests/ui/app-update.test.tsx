import { beforeEach, expect, jest, test } from "@jest/globals";
import * as FS from "expo-file-system/legacy";
import type { NativeApi } from "../../modules/tenisshore-native";
import { prepareApkUpdate } from "../../src/services/appUpdate";

jest.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "file:///cache/",
  makeDirectoryAsync: jest.fn(),
  readDirectoryAsync: jest.fn(),
  getInfoAsync: jest.fn(),
  deleteAsync: jest.fn(),
  createDownloadResumable: jest.fn(),
  moveAsync: jest.fn(),
}));
jest.mock("../../modules/tenisshore-native", () => ({
  nativeApi: () => ({ verifyUpdateApk: mockVerify }),
}));

const release = {
  version: "1.2.0", name: "tenisshore-1.2.0-arm-universal.apk", size: 80,
  url: "https://github.com/glambert590/tenisshore/releases/download/v1.2.0/tenisshore-1.2.0-arm-universal.apk",
  expectedHash: "a".repeat(64),
};
const uri = `file:///cache/updates/${release.name}`;
const temporary = uri + ".part";
const mockVerify = jest.fn<NativeApi["verifyUpdateApk"]>();
const fileInfo = (file: string) => ({
  exists: true as const, isDirectory: false, size: release.size, uri: file, modificationTime: 0,
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(FS.readDirectoryAsync).mockResolvedValue([]);
  jest.mocked(FS.deleteAsync).mockResolvedValue(undefined);
  jest.mocked(FS.getInfoAsync).mockImplementation(async (file) =>
    file === temporary ? fileInfo(file) : { exists: false, isDirectory: false, uri: file });
  jest.mocked(FS.createDownloadResumable).mockImplementation((_, file, __, progress) => ({
    downloadAsync: async () => {
      progress?.({ totalBytesWritten: 40, totalBytesExpectedToWrite: 80 });
      return { uri: file, status: 200 };
    },
  }) as ReturnType<typeof FS.createDownloadResumable>);
});

test("downloads into a staging file and only exposes it after successful verification", async () => {
  mockVerify.mockResolvedValue(true);
  const progress = jest.fn();
  await expect(prepareApkUpdate(release, progress)).resolves.toBe(uri);
  expect(FS.createDownloadResumable).toHaveBeenCalledWith(release.url, temporary, {}, expect.any(Function));
  expect(mockVerify).toHaveBeenCalledWith(temporary, release.expectedHash);
  expect(FS.moveAsync).toHaveBeenCalledWith({ from: temporary, to: uri });
  expect(progress.mock.calls).toEqual([[50], [100]]);
});

test("rejects a damaged APK and removes the download", async () => {
  mockVerify.mockResolvedValue(false);
  await expect(prepareApkUpdate(release, jest.fn())).rejects.toThrow("no coincide");
  expect(FS.moveAsync).not.toHaveBeenCalled();
  expect(FS.deleteAsync).toHaveBeenLastCalledWith(temporary, { idempotent: true });
});

test("reuses a verified download when the user returns from Android settings", async () => {
  jest.mocked(FS.getInfoAsync).mockImplementation(async (file) => fileInfo(file));
  mockVerify.mockResolvedValue(true);
  await expect(prepareApkUpdate(release, jest.fn())).resolves.toBe(uri);
  expect(mockVerify).toHaveBeenCalledWith(uri, release.expectedHash);
  expect(FS.createDownloadResumable).not.toHaveBeenCalled();
});
