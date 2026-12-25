export interface InvoiceTemplate {
  id: string;
  name: string;
  business: string;
  body: string;
}

export interface Invoice {
  id: string;
  templateName: string;
  business: string;
  createdAt: string;
  text: string;
}

const marker = /\{\s*([\p{L}\p{N}][\p{L}\p{N}_ -]*)\s*\}/gu;
const fieldKey = (name: string) => name.trim().normalize("NFC").toLowerCase();

export function invoiceFields(body: string): string[] {
  const fields = new Map<string, string>();
  for (const match of body.matchAll(marker)) {
    const name = match[1].trim();
    const key = fieldKey(name);
    if (!fields.has(key)) fields.set(key, name);
  }
  return [...fields.values()];
}

export function renderInvoice(body: string, values: ReadonlyMap<string, string>): string {
  const fields = new Map([...values].map(([name, value]) => [fieldKey(name), value.trim()]));
  const missing = invoiceFields(body).filter((name) => !fields.get(fieldKey(name)));
  if (missing.length) throw new Error(`Completa los campos: ${missing.join(", ")}.`);
  return body.replace(marker, (_, name: string) => fields.get(fieldKey(name)) ?? "").trim();
}
