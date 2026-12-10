import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const script = fileURLToPath(new URL("./preview-piper-asset-release.mjs", import.meta.url));
const header = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const freshLoader = 'export const loader = "fresh";\n';

async function app(t) {
  const root = await mkdtemp(join(tmpdir(), "piper-release-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function pkg(name, version, files) {
    const dir = join(root, "node_modules", ".pnpm", `${name}@${version}`, "node_modules", name);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "package.json"), JSON.stringify({ name, version }));
    for (const [filename, contents] of Object.entries(files)) {
      const path = join(dir, filename);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, contents);
    }
    return dir;
  }
  const piper = await pkg("piper-plus", "0.9.1", {
    "dist/rust-wasm/piper_plus_wasm.js": freshLoader,
    "dist/rust-wasm/piper_plus_wasm_bg.wasm": header,
  });
  await pkg("piper-plus", "0.8.1", {
    "dist/rust-wasm/piper_plus_wasm.js": 'export const loader = "old";\n',
    "dist/rust-wasm/piper_plus_wasm_bg.wasm": header,
  });
  const ortFiles = Object.fromEntries(
    ["", ".jsep", ".asyncify", ".jspi"].flatMap((flavor) => [
      [`dist/ort-wasm-simd-threaded${flavor}.mjs`, "export const wasm = true;\n"],
      [`dist/ort-wasm-simd-threaded${flavor}.wasm`, header],
    ]),
  );
  const ort = await pkg("onnxruntime-web", "1.31.1", ortFiles);
  await symlink(piper, join(root, "node_modules", "piper-plus"), "junction");
  await symlink(ort, join(root, "node_modules", "onnxruntime-web"), "junction");
  function run(...args) {
    const options = { cwd: root, encoding: "utf-8" };
    return spawnSync(process.execPath, [script, ...args], options);
  }
  return { root, piper, ort, run };
}

function checked(run) {
  const result = run("0.9.1", "1.31.1");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  return JSON.parse(result.stdout);
}

function rejected(result, clue) {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, clue);
}

test("plans complete direct installs in separate namespaces with file hashes", async (t) => {
  const { run } = await app(t);
  const release = checked(run);
  const [piper, ort] = release.releases;
  assert.equal(release.previewOnly, true);
  assert.equal(piper.version, "0.9.1");
  assert.equal(ort.version, "1.31.1");
  assert.match(piper.namespace, /^piper-wasm\/releases\/piper-plus\/0\.9\.1-[a-f0-9]{64}$/);
  assert.match(ort.namespace, /^piper-wasm\/releases\/onnxruntime-web\/1\.31\.1-[a-f0-9]{64}$/);
  assert.equal(piper.files.length, 2);
  assert.equal(ort.files.length, 8);
  assert.equal(piper.files[0].sha256, createHash("sha256").update(freshLoader).digest("hex"));
  for (const group of release.releases) {
    assert.equal(new Set(group.files.map((f) => f.objectKey)).size, group.files.length);
    assert.ok(group.files.every((f) => f.objectKey === group.namespace + "/" + f.name));
  }
});

test("identical files produce identical manifests from two install roots", async (t) => {
  const a = await app(t);
  const b = await app(t);
  assert.deepEqual(checked(a.run), checked(b.run));
});

test("changed loader bytes move only that package to a new namespace", async (t) => {
  const { piper, run } = await app(t);
  const before = checked(run);
  const loader = join(piper, "dist/rust-wasm/piper_plus_wasm.js");
  await writeFile(loader, 'export const loader = "changed";\n');
  const after = checked(run);
  assert.notEqual(before.releases[0].namespace, after.releases[0].namespace);
  assert.deepEqual(before.releases[1], after.releases[1]);
});

test("does not select an older entry from the .pnpm virtual store", async (t) => {
  const { run } = await app(t);
  rejected(run("0.8.1", "1.31.1"), /expected 0\.8\.1; installed piper-plus@0\.9\.1/);
});

test("one missing sidecar in the second package prevents a partial plan", async (t) => {
  const { run, ort } = await app(t);
  await rm(join(ort, "dist/ort-wasm-simd-threaded.jspi.wasm"));
  rejected(run("0.9.1", "1.31.1"), /failed preflight for ort-wasm-simd-threaded\.jspi\.wasm/);
});

test("rejects corrupt WASM and empty loader files", async (t) => {
  const { run, piper } = await app(t);
  const wasm = join(piper, "dist/rust-wasm/piper_plus_wasm_bg.wasm");
  await writeFile(wasm, "not wasm");
  rejected(run("0.9.1", "1.31.1"), /invalid asset: piper_plus_wasm_bg\.wasm/);
  await writeFile(wasm, header);
  await writeFile(join(piper, "dist/rust-wasm/piper_plus_wasm.js"), "");
  rejected(run("0.9.1", "1.31.1"), /invalid asset: piper_plus_wasm\.js/);
});

test("refuses a sidecar symlink outside the package", async (t) => {
  const { run, piper, root } = await app(t);
  const wasm = join(piper, "dist/rust-wasm/piper_plus_wasm_bg.wasm");
  const outside = join(root, "unrelated.wasm");
  await writeFile(outside, header);
  await rm(wasm);
  await symlink(outside, wasm);
  rejected(run("0.9.1", "1.31.1"), /Refusing to read non-package file/);
});

test("rejects ranges or omitted release versions", async (t) => {
  const { run } = await app(t);
  rejected(run("^0.9.1", "1.31.1"), /Usage:/);
  rejected(run("0.9.1"), /Usage:/);
});
