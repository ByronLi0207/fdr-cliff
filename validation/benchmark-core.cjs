"use strict";

const { createHash } = require("node:crypto");
const { cpus } = require("node:os");
const { resolve } = require("node:path");

const engine = process.argv[2] ? resolve(process.argv[2]) : "../docs/core.js";
const { bhLaw, gaussianCdf } = require(engine);

const m = 189;
const q = 0.05;
const counts = [63, 63, 63];
const effects = [1, 2];
const alternatives = effects.map((effect, i) => ({
  count: counts[i + 1],
  cdf: gaussianCdf(m, q, effect),
}));
const start = performance.now();
const law = bhLaw({ m, q, alternatives });
const milliseconds = performance.now() - start;

console.log(JSON.stringify({
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  cpu: cpus()[0]?.model,
  m,
  q,
  counts,
  effects,
  states: counts.reduce((product, count) => product * (count + 1), 1),
  milliseconds,
  jointCells: law.joint.length,
  sha256: createHash("sha256").update(JSON.stringify(law)).digest("hex"),
}, null, 2));
