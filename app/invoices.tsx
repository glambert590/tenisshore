import { useCallback, useMemo, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Stack, useFocusEffect } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { uuid } from "expo-modules-core";
import { Button, Field, PageHeader, Panel, Screen, reportError, useUi } from "../src/components/ui";
import { AppDrawer, MenuControl } from "../src/components/AppDrawer";
import { useCatalog } from "../src/data/context";
import { invoiceFields, invoiceTextParts, renderInvoice, type Invoice, type InvoiceTemplate } from "../src/domain/invoices";
import { shareInvoiceText } from "../src/services/share";

const starter = "Fecha: {Fecha}\nCliente: {Nombre}\nTeléfono: {Teléfono}\nProducto: {Producto}\nPrecio: {Precio}\nTotal: {Precio total}";
const commonFields = ["Fecha", "Nombre", "Teléfono", "Producto", "Talla", "Cantidad", "Precio", "Precio total"];

type ViewMode =
  | { kind: "list" }
  | { kind: "choose" }
  | { kind: "template"; template: InvoiceTemplate }
  | { kind: "compose"; template: InvoiceTemplate }
  | { kind: "invoice"; invoice: Invoice }
  | { kind: "editInvoice"; invoice: Invoice };

export default function InvoicesScreen() {
  const repo = useCatalog();
  const { colors, styles } = useUi();
  const [templates, setTemplates] = useState<InvoiceTemplate[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [menu, setMenu] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [tab, setTab] = useState<"history" | "templates">("history");
  const [mode, setMode] = useState<ViewMode>({ kind: "list" });
  const [values, setValues] = useState(new Map<string, string>());
  const [invoiceName, setInvoiceName] = useState("");
  const [invoiceText, setInvoiceText] = useState("");
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const locked = useRef(false);
  const selection = useRef<{ line: number; part: number; start: number; end: number } | null>(null);
  const template = "template" in mode ? mode.template : undefined;
  const fields = useMemo(() => invoiceFields(template?.body ?? ""), [template?.body]);
  const preview = template && fields.every((field) => values.get(field)?.trim())
    ? renderInvoice(template.body, values) : null;

  useFocusEffect(useCallback(() => {
    let active = true;
    Promise.all([repo.listInvoiceTemplates(), repo.listInvoices(), repo.listDrafts()])
      .then(([items, history, drafts]) => {
        if (active) { setTemplates(items); setInvoices(history); setPendingCount(drafts.length); }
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

  function editLine(index: number, change: (line: string) => string) {
    if (!template) return;
    const lines = template.body.split("\n");
    lines[index] = change(lines[index] ?? "");
    changeTemplate({ body: lines.join("\n") });
  }

  function insertField(name: string) {
    if (!template) return false;
    const field = name.trim();
    if (!field || !/^[\p{L}\p{N}][\p{L}\p{N}_ -]*$/u.test(field)) {
      reportError(new Error("Usa letras, números, espacios, guiones o guiones bajos para el nombre del campo."));
      return false;
    }
    const cursor = selection.current;
    const line = cursor ? template.body.split("\n")[cursor.line] : undefined;
    const part = line !== undefined && cursor ? invoiceTextParts(line)[cursor.part] : undefined;
    if (cursor && part?.kind === "text") {
      const start = part.start + Math.min(part.value.length, cursor.start);
      const end = part.start + Math.min(part.value.length, cursor.end);
      editLine(cursor.line, (text) => text.slice(0, start) + `{${field}}` + text.slice(end));
      selection.current = { line: cursor.line, part: cursor.part + 2, start: 0, end: 0 };
    } else {
      const body = template.body.trimEnd();
      changeTemplate({ body: [body, `${field}: {${field}}`].filter(Boolean).join("\n") });
    }
    return true;
  }

  function compose(chosen: InvoiceTemplate) {
    setInvoiceName("");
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

  function goBack() {
    if (mode.kind === "editInvoice") viewInvoice(mode.invoice);
    else if (mode.kind === "compose") setMode({ kind: "choose" });
    else setMode({ kind: "list" });
  }

  return (
    <Screen>
      <Stack.Screen options={{
        headerBackVisible: false,
        headerLeft: () => <MenuControl back={mode.kind !== "list"} disabled={busy}
          onPress={mode.kind === "list" ? () => setMenu(true) : goBack} />,
      }} />
      <AppDrawer visible={menu} pendingCount={pendingCount} current="/invoices" onClose={() => setMenu(false)} />
      {mode.kind === "list" && (
        <>
          <PageHeader compact title="Facturas" />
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
              {invoices.map((item) => entry(item.name?.trim() || "Factura sin nombre",
                `Plantilla: ${item.templateName}\nCreada: ${new Date(item.createdAt).toLocaleString("es-VE")}`,
                () => viewInvoice(item), item.id))}
              {!invoices.length && <Text style={styles.note}>Aquí aparecen las facturas que guardes.</Text>}
            </>
          )}
        </>
      )}

      {mode.kind === "choose" && (
        <>
          <PageHeader compact title="Elige una plantilla" />
          {templates.map((item) => entry(item.name, item.business, () => compose(item), item.id))}
          {!templates.length && <Button title="Crear mi primera plantilla" onPress={() => editTemplate()} />}
        </>
      )}

      {mode.kind === "template" && (
        <>
          <PageHeader compact title={templates.some((item) => item.id === mode.template.id) ? "Editar plantilla" : "Nueva plantilla"} />
          <Panel title="Nombre y negocio">
            <Field label="Nombre de la plantilla" value={mode.template.name} editable={!busy}
              onChangeText={(name) => changeTemplate({ name })} placeholder="Venta al cliente" />
            <Field label="Negocio (opcional)" value={mode.template.business} editable={!busy}
              onChangeText={(business) => changeTemplate({ business })} />
          </Panel>
          <Panel title="Texto de la factura">
            {mode.template.body.split("\n").map((line, lineIndex) => (
              <View key={lineIndex} className="min-h-12 flex-row flex-wrap items-center gap-1 rounded-xl border px-2 py-1"
                style={{ borderColor: colors.border, backgroundColor: colors.bg }}>
                {invoiceTextParts(line).map((part, partIndex) => part.kind === "field" ? (
                  <Pressable key={partIndex} accessibilityRole="button" disabled={busy}
                    accessibilityLabel={`Quitar campo ${part.value} de la línea ${lineIndex + 1}`}
                    onPress={() => {
                      selection.current = null;
                      editLine(lineIndex, (text) => text.slice(0, part.start) + text.slice(part.end));
                    }}
                    className="min-h-11 flex-row items-center gap-2 rounded-xl px-3"
                    style={{ backgroundColor: colors.tint }}>
                    <Text className="font-bold" style={{ color: colors.accent }}>{part.value.replaceAll("_", " ")}</Text>
                    <Text style={{ color: colors.accent }}>×</Text>
                  </Pressable>
                ) : (
                  <TextInput key={partIndex}
                    accessibilityLabel={`Texto fijo, línea ${lineIndex + 1}, parte ${Math.floor(partIndex / 2) + 1}`}
                    value={part.value} editable={!busy} multiline autoCorrect={false}
                    className="min-h-11 flex-shrink px-1 text-base"
                    style={{ color: colors.ink, width: Math.min(240, Math.max(38, (part.value.length + 1) * 9)) }}
                    onFocus={() => {
                      selection.current = { line: lineIndex, part: partIndex, start: part.value.length, end: part.value.length };
                    }}
                    onSelectionChange={({ nativeEvent }) => {
                      if (selection.current?.line === lineIndex && selection.current.part === partIndex) {
                        selection.current = { line: lineIndex, part: partIndex, ...nativeEvent.selection };
                      }
                    }}
                    onChangeText={(value) => editLine(lineIndex, (text) =>
                      text.slice(0, part.start) + value + text.slice(part.end))}
                  />
                ))}
              </View>
            ))}
            <Button title="Añadir línea de texto" secondary disabled={busy} onPress={() => {
              selection.current = null;
              changeTemplate({ body: mode.template.body + "\n" });
            }} />
            <Text style={styles.note}>Toca el texto para editarlo. Puedes insertar campos con los botones de abajo o quitar uno con ×.</Text>
            <View style={styles.row}>
              {commonFields.map((name) => (
                <Button key={name} title={`+ ${name}`} secondary disabled={busy} onPress={() => insertField(name)} />
              ))}
            </View>
            <Field label="Nombre de un campo personalizado" value={custom} onChangeText={setCustom} editable={!busy} />
            <Button title="Insertar campo personalizado" secondary disabled={busy || !custom.trim()}
              onPress={() => { if (insertField(custom)) setCustom(""); }} />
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
          <PageHeader compact title="Nueva factura" detail={[mode.template.name, mode.template.business].filter(Boolean).join(" · ")} />
          <Panel title="Identificación">
            <Field label="Nombre de la factura" value={invoiceName} onChangeText={setInvoiceName}
              editable={!busy} placeholder="Ej. Venta a Ana" />
            <Text style={styles.note}>Este nombre identifica la factura en tu historial.</Text>
          </Panel>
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
            const name = invoiceName.trim();
            if (!name) throw new Error("Escribe un nombre para identificar la factura.");
            const invoice: Invoice = {
              name,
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
          <PageHeader compact title={mode.invoice.name || "Factura guardada"}
            detail={`Plantilla: ${mode.invoice.templateName} · Creada: ${new Date(mode.invoice.createdAt).toLocaleString("es-VE")}`} />
          <Button title="Editar factura" secondary disabled={busy} onPress={() => {
            setInvoiceName(mode.invoice.name ?? "");
            setInvoiceText(mode.invoice.text);
            setMode({ kind: "editInvoice", invoice: mode.invoice });
          }} />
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

      {mode.kind === "editInvoice" && (
        <>
          <PageHeader compact title="Editar factura" detail={`Plantilla: ${mode.invoice.templateName}`} />
          <Panel title="Datos de la factura">
            <Field label="Nombre de la factura" value={invoiceName} onChangeText={setInvoiceName} editable={!busy} />
            <Field label="Texto para enviar" multiline value={invoiceText} onChangeText={setInvoiceText}
              style={[styles.input, { minHeight: 180, textAlignVertical: "top" }]} editable={!busy} />
          </Panel>
          <Button title="Guardar cambios" disabled={busy} onPress={() => perform(async () => {
            const name = invoiceName.trim();
            const text = invoiceText.trim();
            if (!name || !text) throw new Error("Escribe el nombre y el texto de la factura.");
            const invoice = { ...mode.invoice, name, text };
            await repo.updateInvoice(invoice);
            setInvoices((items) => items.map((item) => item.id === invoice.id ? invoice : item));
            viewInvoice(invoice);
          })} />
        </>
      )}

      {mode.kind !== "list" && (
        <Button title={mode.kind === "invoice" ? "Volver al historial" : mode.kind === "compose" ? "Volver a plantillas" : "Volver"}
          secondary disabled={busy} onPress={goBack} />
      )}
    </Screen>
  );
}
