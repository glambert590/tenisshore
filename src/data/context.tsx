import { recoverDraftMeasurements } from "../domain/draft";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import * as SQLite from "expo-sqlite";
import { CatalogRepository } from "./repository";
import { ensureFolders, removeFile } from "../services/files";
import { saveImportedCard } from "../services/cardPhotos";
import { logAppError, shareAppDiagnostics } from "../services/appDiagnostics";
import { scheduleBrandReview } from "../services/brandReview";
import { applyPendingCards } from "../domain/pendingCards";
import { ActivityIndicator, Alert, AppState, Button, Text, View } from "react-native";

const Context = createContext<CatalogRepository | null>(null);
export function CatalogProvider({ children }: { children: ReactNode }) {
  const [repo, setRepo] = useState<CatalogRepository | null>(null);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  useEffect(() => {
    if (!repo) return;
    scheduleBrandReview(repo);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") scheduleBrandReview(repo);
    });
    return () => subscription.remove();
  }, [repo]);
  useEffect(() => {
    let mounted = true;
    (async () => {
      await ensureFolders();
      const db = await SQLite.openDatabaseAsync("tenisshore.db");
      const repository = new CatalogRepository({
        exec: (sql) => db.execAsync(sql),
        run: async (sql, params = []) => {
          await db.runAsync(sql, params);
        },
        all: (sql, params = []) => db.getAllAsync(sql, params),
      });
      await repository.init();
      if (!mounted) return;
      const stored = await repository.listDrafts();
      const drafts = [];
      for (const draft of stored) {
        if (!mounted) return;
        const recovered = recoverDraftMeasurements(draft);
        if (recovered === draft) drafts.push(draft);
        else {
          try {
            await repository.saveDraft(recovered);
            drafts.push(recovered);
          } catch (error) {
            logAppError("catalog.recoverDraft", error);
            drafts.push(draft);
          }
        }
      }
      if (!mounted) return;
      const { applied, failed } = await applyPendingCards(
        drafts,
        async (card, draft) => {
          if (!mounted) throw new Error("El catálogo se cerró.");
          try {
            await saveImportedCard(repository, card, draft.imageUri, draft.ocr, draft);
          } catch (error) {
            logAppError("catalog.applyPending", error);
            throw error;
          }
          if (!draft.splitProduct) await removeFile(draft.imageUri).catch(() => undefined);
        },
        (done, total) => { if (mounted) setProgress(`Aplicando fichas pendientes: ${done} de ${total}`); },
      );
      if (mounted) {
        setRepo(repository);
        if (applied || failed) {
          Alert.alert("Fichas pendientes", [
            applied ? `Aplicadas automáticamente: ${applied}.` : "",
            failed ? `Siguen pendientes por un error al guardar: ${failed}.` : "",
          ].filter(Boolean).join("\n"));
        }
      }
    })().catch((e) => {
      logAppError("catalog.open", e);
      if (mounted) setError(e instanceof Error ? e.message : String(e));
    });
    return () => {
      mounted = false;
    };
  }, []);
  if (error)
    return (
      <View style={{ padding: 24, paddingTop: 80 }}>
        <Text accessibilityRole="alert">
          No se pudo abrir el catálogo: {error}
        </Text>
        <Text>No borres los datos de la app. Cierra y vuelve a abrir.</Text>
        <Button title="Enviar reporte" onPress={() => {
          void shareAppDiagnostics().catch((failure) => {
            Alert.alert("Reporte de diagnóstico", failure instanceof Error ? failure.message : String(failure));
          });
        }} />
      </View>
    );
  if (!repo)
    return (
      <View style={{ flex: 1, justifyContent: "center" }}>
        <ActivityIndicator
          size="large"
          accessibilityLabel="Abriendo catálogo"
        />
        {progress ? <Text accessibilityLiveRegion="polite" style={{ textAlign: "center", marginTop: 12 }}>{progress}</Text> : null}
      </View>
    );
  return <Context.Provider value={repo}>{children}</Context.Provider>;
}
export function useCatalog(): CatalogRepository {
  const value = useContext(Context);
  if (!value) throw new Error("Catálogo no disponible.");
  return value;
}
