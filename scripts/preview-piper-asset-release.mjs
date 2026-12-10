// Read-only preflight: no R2 writes, active-release changes, or Wrangler calls.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

const piperFiles = ["piper_plus_wasm.js", "piper_plus_wasm_bg.wasm"];
const ortFiles = ["", ".jsep", ".asyncify", ".jspi"].flatMap((flavor) => [
  `ort-wasm-simd-threaded${flavor}.mjs`,
  `ort-wasm-simd-threaded${flavor}.wasm`,
]);
const wasmHeader = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
const versionPattern = /^\d+\.\d+\.\d+(?:-[\da-zA-Z]+(?:[.-][\da-zA-Z]+)*)?$/;

function within(directory, candidate) {
  const suffix = relative(directory, candidate);
  return suffix !== "" && !isAbsolute(suffix) && suffix !== ".." && !suffix.startsWith(`..${sep}`);
}

async function describeFile(packageRoot, subDirectory, name) {
  const path = await realpath(join(packageRoot, subDirectory, name));
  if (!within(packageRoot, path) || !(await stat(path)).isFile()) {
    throw new Error(`Refusing to read non-package file: ${name}`);
  }
  const hash = createHash("sha256");
  let bytes = 0;
  let prefix = Buffer.alloc(0);
  for await (const buffer of createReadStream(path)) {
    if (prefix.length < wasmHeader.length) {
      prefix = Buffer.concat([prefix, buffer.subarray(0, wasmHeader.length - prefix.length)]);
    }
    hash.update(buffer);
    bytes += buffer.length;
  }
  if (bytes === 0 || (name.endsWith(".wasm") && !prefix.equals(wasmHeader))) {
    throw new Error(`Empty or invalid asset: ${name}`);
  }
  return { name, bytes, sha256: hash.digest("hex") };
}

async function describePackage(root, name, expectedVersion, subDirectory, names) {
  // These are direct app dependencies. Follow their top-level symlink, never the
  // first matching .pnpm directory (several versions can coexist).
  const modulesRoot = await realpath(join(root, "node_modules"));
  const packageRoot = await realpath(join(modulesRoot, name));
  if (!within(modulesRoot, packageRoot)) {
    throw new Error(`Package outside app node_modules: ${name}`);
  }
  const metadata = await realpath(join(packageRoot, "package.json"));
  if (!within(packageRoot, metadata)) throw new Error(`Package metadata outside package: ${name}`);
  const pkg = JSON.parse(await readFile(metadata, "utf8"));
  if (pkg.name !== name || pkg.version !== expectedVersion) {
    throw new Error(`${name}: expected ${expectedVersion}; installed ${pkg.name}@${pkg.version}`);
  }

  const files = [];
  for (const file of names) {
    try {
      files.push(await describeFile(packageRoot, subDirectory, file));
    } catch (error) {
      throw new Error(`${name}@${expectedVersion}: failed preflight for ${file}`, { cause: error });
    }
  }
  // Stable order, package identity, exact bytes. Even a same-version repack gets
  // a new namespace; reinstall location and current time don't change it.
  const id = createHash("sha256")
    .update(JSON.stringify([1, name, expectedVersion, files]))
    .digest("hex");
  const namespace = `piper-wasm/releases/${name}/${expectedVersion}-${id}`;
  return {
    package: name,
    version: expectedVersion,
    namespace,
    files: files.map((file) => ({ ...file, objectKey: `${namespace}/${file.name}` })),
  };
}

async function main() {
  const [piperVersion, ortVersion, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    !versionPattern.test(piperVersion ?? "") ||
    !versionPattern.test(ortVersion ?? "")
  ) {
    throw new Error(
      "Usage: node scripts/preview-piper-asset-release.mjs <exact-piper-plus-version> <exact-ort-version>",
    );
  }
  const root = process.cwd();
  const releases = [
    await describePackage(root, "piper-plus", piperVersion, "dist/rust-wasm", piperFiles),
    await describePackage(root, "onnxruntime-web", ortVersion, "dist", ortFiles),
  ];
  // Write no partial plan if any loader or runtime is missing.
  console.log(JSON.stringify({ schema: 1, previewOnly: true, releases }, null, 2));
}

main().catch((error) => {
  console.error(error.message);
  if (error.cause) console.error(error.cause.message);
  process.exitCode = 1;
});
