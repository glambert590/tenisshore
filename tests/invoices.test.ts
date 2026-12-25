import { test } from "node:test";
import assert from "node:assert/strict";
import { invoiceFields, invoiceTextParts, renderInvoice } from "../src/domain/invoices.ts";

test("a template extracts custom and repeated fields while retaining its text and line breaks", () => {
  const body = "Factura\nCliente: {Nombre}\nTotal: {Precio total}\nGracias, { nombre }.\nReferencia: {telefono}";
  assert.deepEqual(invoiceFields(body), ["Nombre", "Precio total", "telefono"]);
  assert.equal(renderInvoice(body, new Map([
    ["Nombre", " Ana "], ["Precio total", "$33.00"], ["telefono", "04120000000"],
  ])), "Factura\nCliente: Ana\nTotal: $33.00\nGracias, Ana.\nReferencia: 04120000000");
  assert.throws(() => renderInvoice(body, new Map([["Nombre", "Ana"]])), /Precio total, telefono/);
});

test("the template editor separates fixed text from readable field names", () => {
  assert.deepEqual(
    invoiceTextParts("Total: {Precio total} USD").map(({ kind, value }) => [kind, value]),
    [["text", "Total: "], ["field", "Precio total"], ["text", " USD"]],
  );
});
