import assert from "node:assert/strict";
import { test } from "node:test";
import { reliableBrand } from "../src/domain/brandVision.ts";

const vector = (x: number, y: number) => [x, y, ...Array<number>(1278).fill(0)];

test("a single confirmed brand can match a nearly identical photo and rejects weaker matches", () => {
  const references = [{ brand: "Nike", vector: vector(1, 0) }];
  assert.equal(reliableBrand(vector(1, 0), references), "Nike");
  assert.equal(reliableBrand(vector(0.97, Math.sqrt(1 - 0.97 ** 2)), references), undefined);
  assert.equal(reliableBrand(vector(1, 0), [...references, { brand: "Adidas", vector: vector(1, 0) }]), undefined);
});
