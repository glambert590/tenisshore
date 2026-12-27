export default ({ config }) => {
  if (process.env.EXPO_PUBLIC_TENISSHORE_PREVIEW !== "1") return config;
  const build = Number(process.env.TENISSHORE_PREVIEW_BUILD ?? 1);
  if (!Number.isSafeInteger(build) || build < 1 || build > 2100000000) {
    throw new Error("El número de compilación de prueba no es válido.");
  }
  return {
    ...config,
    name: "Tenisshore Pruebas",
    scheme: "tenisshore-pruebas",
    version: process.env.EXPO_PUBLIC_TENISSHORE_PREVIEW_VERSION ?? `${config.version}-prueba.${build}`,
    android: { ...config.android, package: "com.glambert590.tenisshore.preview", versionCode: build },
  };
};
