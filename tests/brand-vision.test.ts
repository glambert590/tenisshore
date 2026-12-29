import assert from "node:assert/strict";
import { test } from "node:test";
import { reliableBrand, splitBrandContext } from "../src/domain/brandVision.ts";
import type { ImportDraft } from "../src/domain/types.ts";

const vector = (x: number, y: number) => [x, y, ...Array<number>(1278).fill(0)];

test("a single confirmed brand can match a nearly identical photo and rejects weaker matches", () => {
  const references = [{ brand: "Nike", vector: vector(1, 0) }];
  assert.equal(reliableBrand(vector(1, 0), references), "Nike");
  assert.equal(reliableBrand(vector(0.97, Math.sqrt(1 - 0.97 ** 2)), references), undefined);
  assert.equal(reliableBrand(vector(1, 0), [...references, { brand: "Adidas", vector: vector(1, 0) }]), undefined);
});

test("a visual match requires both the minimum score and a lead over the next brand", () => {
  const query = vector(1, 0);
  const reference = (brand: string, score: number) => ({ brand, vector: vector(score, Math.sqrt(1 - score ** 2)) });
  assert.equal(reliableBrand(query, [reference("Nike", 0.89), reference("Adidas", 0.84)]), "Nike");
  assert.equal(reliableBrand(query, [reference("Nike", 0.87), reference("Adidas", 0.79)]), undefined);
  assert.equal(reliableBrand(query, [reference("Nike", 0.89), reference("Adidas", 0.86)]), undefined);
});

test("split context is limited to the same original and requires agreement", () => {
  const split = (imageUri: string, brand: string, splitProduct = true) =>
    ({ kind: "card", imageUri, splitProduct, patch: { brand } }) as ImportDraft;
  const context = splitBrandContext([
    split("original", "Nike"), split("original", "nike"), split("original", ""),
    split("conflict", "Nike"), split("conflict", "Adidas"), split("single", "Nike", false),
  ]);
  assert.equal(context.size, 1);
  assert.equal(context.get("original")?.toLowerCase(), "nike");
});
