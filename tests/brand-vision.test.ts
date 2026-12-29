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

test("two different confirmed models can corroborate a match without lowering the closest-photo rule", () => {
  const withScore = (score: number, position: number) => {
    const result = vector(score, 0);
    result[position] = Math.sqrt(1 - score ** 2);
    return result;
  };
  const closest = { brand: "Nike", family: "39", vector: withScore(0.92, 1) };
  const corroborates = { brand: "Nike", family: "41", vector: withScore(0.90, 2) };
  const competitor = { brand: "Adidas", family: "51", vector: withScore(0.84, 3) };
  const query = vector(1, 0);
  assert.equal(reliableBrand(query, [closest, corroborates, competitor]), "Nike");
  assert.equal(reliableBrand(query, [closest, { ...corroborates, family: "39" }, competitor]), undefined);
  assert.equal(reliableBrand(query, [closest, { ...closest, family: "41" }, competitor]), undefined);
  assert.equal(reliableBrand(query, [closest, corroborates, { ...competitor, vector: withScore(0.90, 3) }]), undefined);
});
