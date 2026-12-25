import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { uuid } from "expo-modules-core";
import { Button, Field, PageHeader, Panel, Screen, reportError, useUi } from "../src/components/ui";
import { useCatalog } from "../src/data/context";
import { invoiceFields, renderInvoice, type Invoice, type InvoiceTemplate } from "../src/domain/invoices";
import { shareInvoiceText } from "../src/services/share";

const starter = "Fecha: {Fecha}\nCliente: {Nombre}\nTeléfono: {Teléfono}\nProducto: {Producto}\nPrecio: {Precio}\nTotal: {Precio total}";
const commonFields = ["Fecha", "Nombre", "Teléfono", "Producto", "Talla", "Cantidad", "Precio", "Precio total"];

type ViewMode =
  | { kind: "list" }
  | { kind: "choose" }
  | { kind: "template"; template: InvoiceTemplate }
  | { kind: "compose"; template: InvoiceTemplate }
  | { kind: "invoice"; invoice: Invoice };

export default function InvoicesScreen() {
  const repo = useCatalog();
  const { colors, styles } = useUi();
  const [templates, setTemplates] = useState<InvoiceTemplate[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [tab, setTab] = useState<"history" | "templates">("history");
  const [mode, setMode] = useState<ViewMode>({ kind: "list" });
  const [values, setValues] = useState(new Map<string, string>());
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const locked = useRef(false);
  const selection = useRef<{ start: number; end: number } | null>(null);
  const template = "template" in mode ? mode.template : undefined;
  const fields = useMemo(() => invoiceFields(template?.body ?? ""), [template?.body]);
  const preview = template && fields.every((field) => values.get(field)?.trim())
    ? renderInvoice(template.body, values) : null;

  useFocusEffect(useCallback(() => {
    let active = true;
    Promise.all([repo.listInvoiceTemplates(), repo.listInvoices()])
      .then(([items, history]) => {
        if (active) { setTemplates(items); setInvoices(history); }
      })
      .catch((error) => { if (active) reportError(error); });
    return () => { active = false; };
  }, [repo]));

  async function perform(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      reportError(error);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  function editTemplate(draft?: InvoiceTemplate) {
    selection.current = null;
    setCustom("");
    setMode({ kind: "template", template: draft ?? { id: uuid.v4(), name: "", business: "", body: starter } });
  }

  function changeTemplate(patch: Partial<InvoiceTemplate>) {
    setMode((current) => current.kind === "template"
      ? { kind: "template", template: { ...current.template, ...patch } }
      : current);
  }

  function insertField(name: string) {
    if (!template) return;
    const field = name.trim();
    if (!field || !/^[\p{L}\p{N}][\p{L}\p{N}_ -]*$/u.test(field)) {
      reportError(new Error("Usa letras, números, espacios, guiones o guiones bajos para el nombre del campo."));
      return;
    }
    const { body } = template;
    const { start, end } = selection.current ?? { start: body.length, end: body.length };
    const token = `{${field}}`;
    changeTemplate({ body: body.slice(0, start) + token + body.slice(end) });
    selection.current = { start: start + token.length, end: start + token.length };
  }

  function compose(chosen: InvoiceTemplate) {
    setValues(new Map(invoiceFields(chosen.body)
      .filter((field) => field.toLowerCase() === "fecha")
      .map((field) => [field, new Date().toLocaleDateString("es-VE")])));
    setMode({ kind: "compose", template: chosen });
  }

  function viewInvoice(invoice: Invoice) {
    setCopied(false);
    setMode({ kind: "invoice", invoice });
  }

  function entry(title: string, detail: string, onPress: () => void, key: string) {
    return (
      <Pressable key={key} accessibilityRole="button" onPress={onPress}
        className="min-h-16 flex-row items-center gap-3 rounded-2xl border bg-white px-4 py-3"
        style={{ borderColor: colors.border }} android_ripple={{ color: colors.tint }}>
        <View className="flex-1 gap-1">
          <Text className="text-base font-bold" style={{ color: colors.ink }}>{title}</Text>
          {!!detail && <Text style={styles.note}>{detail}</Text>}
        </View>
        <Text className="text-xl" style={{ color: colors.accent }}>›</Text>
      </Pressable>
    );
  }

  return (
    <Screen>
      {mode.kind === "list" && (
        <>
          <PageHeader title="Facturas" />
          <View accessibilityRole="tablist" className="flex-row rounded-2xl p-1" style={{ backgroundColor: colors.tint }}>
            {([["history", "Historial"], ["templates", "Plantillas"]] as const).map(([key, label]) => (
              <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }}
                onPress={() => setTab(key)} className="min-h-12 flex-1 items-center justify-center rounded-xl"
                style={{ backgroundColor: tab === key ? colors.accent : "transparent" }}>
                <Text className="font-bold" style={{ color: tab === key ? "#FFFFFF" : colors.ink }}>{label}</Text>
              </Pressable>
            ))}
          </View>
          {tab === "templates" ? (
            <>
              <Button title="Nueva plantilla" onPress={() => editTemplate()} />
              {templates.map((item) => entry(item.name, item.business, () => editTemplate(item), item.id))}
              {!templates.length && <Text style={styles.note}>Crea una plantilla para el cliente o para tu negocio.</Text>}
            </>
          ) : (
            <>
              <Button title="Nueva factura" onPress={() => setMode({ kind: "choose" })} />
              {invoices.map((item) => entry(item.templateName,
                [item.business, new Date(item.createdAt).toLocaleString("es-VE")].filter(Boolean).join(" · "),
                () => viewInvoice(item), item.id))}
              {!invoices.length && <Text style={styles.note}>Aquí aparecen las facturas que guardes.</Text>}
            </>
          )}
        </>
      )}

      {mode.kind === "choose" && (
        <>
          <PageHeader title="Elige una plantilla" />
          {templates.map((item) => entry(item.name, item.business, () => compose(item), item.id))}
          {!templates.length && <Button title="Crear mi primera plantilla" onPress={() => editTemplate()} />}
        </>
      )}

      {mode.kind === "template" && (
        <>
          <PageHeader title={templates.some((item) => item.id === mode.template.id) ? "Editar plantilla" : "Nueva plantilla"} />
          <Panel title="Nombre y negocio">
            <Field label="Nombre de la plantilla" value={mode.template.name} editable={!busy}
              onChangeText={(name) => changeTemplate({ name })} placeholder="Venta al cliente" />
            <Field label="Negocio (opcional)" value={mode.template.business} editable={!busy}
              onChangeText={(business) => changeTemplate({ business })} />
          </Panel>
          <Panel title="Texto de la factura">
            <Field label="Texto fijo y campos" multiline value={mode.template.body}
              style={[styles.input, { minHeight: 180, textAlignVertical: "top" }]}
              onChangeText={(body) => changeTemplate({ body })}
              onSelectionChange={({ nativeEvent }) => { selection.current = nativeEvent.selection; }}
              editable={!busy} />
            <Text style={styles.note}>Toca un campo para insertarlo donde está el cursor.</Text>
            <View style={styles.row}>
              {commonFields.map((name) => (
                <Button key={name} title={`+ ${name}`} secondary disabled={busy} onPress={() => insertField(name)} />
              ))}
            </View>
            <Field label="Nombre de un campo personalizado" value={custom} onChangeText={setCustom} editable={!busy} />
            <Button title="Insertar campo personalizado" secondary disabled={busy || !custom.trim()}
              onPress={() => { insertField(custom); setCustom(""); }} />
          </Panel>
          <Button title="Guardar plantilla" disabled={busy} onPress={() => perform(async () => {
            const item = {
              ...mode.template, name: mode.template.name.trim(),
              business: mode.template.business.trim(), body: mode.template.body.trim(),
            };
            if (!item.name || !item.body) throw new Error("Escribe el nombre y el texto de la plantilla.");
            await repo.saveInvoiceTemplate(item);
            setTemplates(await repo.listInvoiceTemplates());
            setTab("templates");
            setMode({ kind: "list" });
          })} />
        </>
      )}

      {mode.kind === "compose" && (
        <>
          <PageHeader title="Nueva factura" detail={[mode.template.name, mode.template.business].filter(Boolean).join(" · ")} />
          {fields.length > 0 && (
            <Panel title="Datos de la venta">
              {fields.map((field) => (
                <Field key={field} label={field.replaceAll("_", " ")} value={values.get(field) ?? ""}
                  onChangeText={(value) => setValues((current) => new Map(current).set(field, value))} editable={!busy} />
              ))}
            </Panel>
          )}
          {preview && <Panel title="Vista previa"><Text selectable style={styles.subtitle}>{preview}</Text></Panel>}
          <Button title="Guardar factura" disabled={busy} onPress={() => perform(async () => {
            const invoice: Invoice = {
              id: uuid.v4(),
              createdAt: new Date().toISOString(),
              templateName: mode.template.name,
              business: mode.template.business,
              text: renderInvoice(mode.template.body, values),
            };
            await repo.saveInvoice(invoice);
            setInvoices((items) => [invoice, ...items]);
            setTab("history");
            viewInvoice(invoice);
          })} />
        </>
      )}

      {mode.kind === "invoice" && (
        <>
          <PageHeader title="Factura guardada" detail={[mode.invoice.templateName, mode.invoice.business].filter(Boolean).join(" · ")} />
          <Panel title="Texto de la factura">
            <Text selectable style={styles.subtitle}>{mode.invoice.text}</Text>
          </Panel>
          <Button title="Compartir por WhatsApp" disabled={busy}
            onPress={() => perform(() => shareInvoiceText(mode.invoice.text))} />
          <Button title={copied ? "Texto copiado" : "Copiar texto"} secondary disabled={busy}
            onPress={() => perform(async () => {
              if (!(await Clipboard.setStringAsync(mode.invoice.text))) throw new Error("No se pudo copiar el texto.");
              setCopied(true);
            })} />
        </>
      )}

      {mode.kind !== "list" && (
        <Button title={mode.kind === "invoice" ? "Volver al historial" : "Volver a Facturas"}
          secondary disabled={busy} onPress={() => setMode({ kind: "list" })} />
      )}
    </Screen>
  );
}
