import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import sharp from "sharp";

sharp.cache({ files: 0 });

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKILL_ROOT = join(ROOT, "compress-image");
const SCRIPT = join(SKILL_ROOT, "scripts", "main.mjs");
const temporaryDirectories = [];

after(async () => {
  for (const path of temporaryDirectories) {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      try {
        await rm(path, { recursive: true, force: true });
        break;
      } catch (error) {
        if (!["EBUSY", "EPERM", "EACCES"].includes(error.code) || attempt === 5) throw error;
        await delay(attempt * 25);
      }
    }
  }
});

async function makeTempDirectory() {
  const directory = await mkdtemp(join(tmpdir(), "compress-image-test-"));
  temporaryDirectories.push(directory);
  return directory;
}

function patternedPixels(width = 32, height = 24) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      pixels[index] = (x * 17) % 256;
      pixels[index + 1] = (y * 23) % 256;
      pixels[index + 2] = ((x + y) * 11) % 256;
      pixels[index + 3] = 255;
    }
  }
  return { pixels, width, height };
}

async function makeImage(path, format, options = {}) {
  const { pixels, width, height } = patternedPixels(options.width, options.height);
  let pipeline = sharp(pixels, { raw: { width, height, channels: 4 } });
  if (options.orientation) pipeline = pipeline.withMetadata({ orientation: options.orientation });
  if (format === "png") pipeline = pipeline.png();
  else if (format === "jpeg") pipeline = pipeline.jpeg({ quality: 90 });
  else pipeline = pipeline.webp({ quality: 90 });
  try {
    await pipeline.toFile(path);
  } finally {
    pipeline.destroy();
  }
}

async function makeAnimatedWebp(path) {
  const width = 16;
  const pageHeight = 16;
  const height = pageHeight * 2;
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      pixels[index] = y < pageHeight ? 255 : 0;
      pixels[index + 1] = 0;
      pixels[index + 2] = y < pageHeight ? 0 : 255;
      pixels[index + 3] = 255;
    }
  }
  const image = sharp(pixels, {
    raw: { width, height, channels: 4, pageHeight },
  }).webp({ loop: 0, delay: [100, 100] });
  try {
    await image.toFile(path);
  } finally {
    image.destroy();
  }
}

function runCli(args, extraEnvironment = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      cwd: ROOT,
      env: { ...process.env, ...extraEnvironment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
    child.on("error", rejectPromise);
    child.on("close", (code) => resolvePromise({ code, stdout, stderr }));
  });
}

function parseReport(result) {
  assert.match(result.stdout.trim(), /^\{/);
  return JSON.parse(result.stdout);
}

async function readMetadata(path, options) {
  const image = sharp(path, options);
  try {
    return await image.metadata();
  } finally {
    image.destroy();
  }
}

async function readPixels(path) {
  const image = sharp(path);
  try {
    return await image.raw().toBuffer();
  } finally {
    image.destroy();
  }
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

test("installable Skill layout is complete", async () => {
  assert.equal(await exists(join(ROOT, "SKILL.md")), false);
  for (const relativePath of [
    "SKILL.md",
    "agents/openai.yaml",
    "scripts/main.mjs",
    "LICENSE",
    "NOTICE",
  ]) {
    assert.equal(await exists(join(SKILL_ROOT, relativePath)), true, relativePath);
  }
});

test("static PNG, JPEG, and WebP inputs produce WebP and preserve sources", async () => {
  const directory = await makeTempDirectory();
  for (const [name, format] of [["input-png.png", "png"], ["input-jpeg.jpg", "jpeg"], ["input-webp.webp", "webp"]]) {
    const input = join(directory, name);
    await makeImage(input, format);
    const result = await runCli([input, "--json"]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    const report = parseReport(result);
    assert.equal(report.failures.length, 0);
    assert.equal(report.files.length, 1);
    assert.equal(await exists(input), true);
    assert.equal((await readMetadata(report.files[0].output)).format, "webp");
  }
});

test("PNG output is lossless and rejects an explicit quality", async () => {
  const directory = await makeTempDirectory();
  const input = join(directory, "source.png");
  await makeImage(input, "png");

  const result = await runCli([input, "--format", "png", "--json"]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const output = parseReport(result).files[0].output;
  const originalPixels = await readPixels(input);
  const outputPixels = await readPixels(output);
  assert.deepEqual(outputPixels, originalPixels);

  const rejected = await runCli([input, "--format", "png", "--quality", "80", "--json"]);
  assert.equal(rejected.code, 1);
  assert.match(parseReport(rejected).failures[0].error, /quality is only valid/i);
});

test("WebP quality accepts 1 and 100 and rejects out-of-range values", async () => {
  for (const quality of [1, 100]) {
    const directory = await makeTempDirectory();
    const input = join(directory, `quality-${quality}.png`);
    await makeImage(input, "png");
    const result = await runCli([input, "--quality", String(quality), "--json"]);
    assert.equal(result.code, 0, result.stdout + result.stderr);
  }

  for (const quality of [0, 101]) {
    const directory = await makeTempDirectory();
    const input = join(directory, `invalid-${quality}.png`);
    await makeImage(input, "png");
    const result = await runCli([input, "--quality", String(quality), "--json"]);
    assert.equal(result.code, 1);
    assert.match(parseReport(result).failures[0].error, /integer from 1 to 100/i);
  }
});

test("existing destinations are never overwritten", async () => {
  const directory = await makeTempDirectory();
  const input = join(directory, "photo.png");
  const destination = join(directory, "photo-compressed.webp");
  await makeImage(input, "png");
  await writeFile(destination, "existing destination");
  const before = await readFile(destination);

  const result = await runCli([input, "--json"]);
  assert.equal(result.code, 1);
  assert.match(parseReport(result).failures[0].error, /Destination already exists/);
  assert.deepEqual(await readFile(destination), before);
  assert.equal(await exists(input), true);
});

test("same-format replace atomically keeps the source path", async () => {
  const directory = await makeTempDirectory();
  const input = join(directory, "replace.webp");
  await makeImage(input, "webp");

  const result = await runCli([input, "--format", "webp", "--quality", "30", "--replace", "--json"]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const report = parseReport(result);
  assert.equal(report.files[0].output, input);
  assert.equal(await exists(input), true);
  assert.equal(await exists(join(directory, "replace-compressed.webp")), false);
  assert.equal((await readMetadata(input)).format, "webp");
});

test("cross-format replace creates the new extension before deleting the source", async () => {
  const directory = await makeTempDirectory();
  const input = join(directory, "replace.png");
  const output = join(directory, "replace.webp");
  await makeImage(input, "png");

  const result = await runCli([input, "--format", "webp", "--replace", "--json"]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(parseReport(result).files[0].output, output);
  assert.equal(await exists(input), false);
  assert.equal(await exists(output), true);
});

test("custom output keeps the source and cannot be combined with replace", async () => {
  const directory = await makeTempDirectory();
  const input = join(directory, "source.png");
  const output = join(directory, "custom.webp");
  await makeImage(input, "png");

  const result = await runCli([input, "--output", output, "--json"]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(await exists(input), true);
  assert.equal(await exists(output), true);

  const rejected = await runCli([input, "--output", join(directory, "other.webp"), "--replace", "--json"]);
  assert.equal(rejected.code, 1);
  assert.match(parseReport(rejected).failures[0].error, /cannot be used together/);
});

async function makeDirectoryFixture() {
  const directory = await makeTempDirectory();
  const nested = join(directory, "nested");
  await mkdir(nested);
  await makeImage(join(directory, "root.png"), "png");
  await makeImage(join(directory, "skip-compressed.png"), "png");
  await makeImage(join(nested, "child.jpg"), "jpeg");
  return { directory, nested };
}

test("directory processing is non-recursive by default and skips generated names", async () => {
  const { directory, nested } = await makeDirectoryFixture();
  const result = await runCli([directory, "--json"]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const report = parseReport(result);
  assert.equal(report.files.length, 1);
  assert.equal(await exists(join(directory, "root-compressed.webp")), true);
  assert.equal(await exists(join(directory, "skip-compressed-compressed.webp")), false);
  assert.equal(await exists(join(nested, "child-compressed.webp")), false);
});

test("recursive directory processing includes subdirectories", async () => {
  const { directory, nested } = await makeDirectoryFixture();
  const result = await runCli([directory, "--recursive", "--json"]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const report = parseReport(result);
  assert.equal(report.files.length, 2);
  assert.equal(await exists(join(directory, "root-compressed.webp")), true);
  assert.equal(await exists(join(nested, "child-compressed.webp")), true);
});

test("animated WebP is rejected without changing the source", async () => {
  const directory = await makeTempDirectory();
  const input = join(directory, "animated.webp");
  await makeAnimatedWebp(input);
  assert.equal((await readMetadata(input, { animated: true })).pages, 2);

  const result = await runCli([input, "--json"]);
  assert.equal(result.code, 1);
  assert.match(parseReport(result).failures[0].error, /Animated or multi-page/);
  assert.equal(await exists(input), true);
  assert.equal(await exists(join(directory, "animated-compressed.webp")), false);
});

test("corrupt images fail without leaving output or temporary files", async () => {
  const directory = await makeTempDirectory();
  const input = join(directory, "corrupt.png");
  await writeFile(input, "not an image");

  const result = await runCli([input, "--json"]);
  assert.equal(result.code, 1);
  assert.match(parseReport(result).failures[0].error, /Unreadable or corrupt/);
  assert.equal(await exists(input), true);
  assert.equal(await exists(join(directory, "corrupt-compressed.webp")), false);
  assert.equal((await readdir(directory)).some((name) => name.includes(".compress-image-")), false);
});

test("directory runs preserve successes, report failures, and exit nonzero", async () => {
  const directory = await makeTempDirectory();
  await makeImage(join(directory, "valid.png"), "png");
  await writeFile(join(directory, "broken.jpg"), "not a jpeg");

  const result = await runCli([directory, "--json"]);
  assert.equal(result.code, 1);
  const report = parseReport(result);
  assert.equal(report.files.length, 1);
  assert.equal(report.failures.length, 1);
  assert.equal(report.summary.succeeded, 1);
  assert.equal(report.summary.failed, 1);
  assert.equal(await exists(join(directory, "valid-compressed.webp")), true);
  assert.equal(await exists(join(directory, "broken.jpg")), true);
});

test("EXIF orientation is applied and metadata is stripped", async () => {
  const directory = await makeTempDirectory();
  const input = join(directory, "oriented.jpg");
  await makeImage(input, "jpeg", { width: 40, height: 20, orientation: 6 });
  assert.equal((await readMetadata(input)).orientation, 6);

  const result = await runCli([input, "--json"]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const outputMetadata = await readMetadata(parseReport(result).files[0].output);
  assert.equal(outputMetadata.width, 20);
  assert.equal(outputMetadata.height, 40);
  assert.equal(outputMetadata.orientation, undefined);
  assert.equal(outputMetadata.exif, undefined);
});

test("JSON mode writes one parseable report and keeps diagnostics off stdout", async () => {
  const directory = await makeTempDirectory();
  const input = join(directory, "json.png");
  await makeImage(input, "png");
  const result = await runCli([input, "--json"]);
  const report = parseReport(result);
  assert.equal(report.summary.succeeded, 1);
  assert.equal(result.stdout.trim().split("\n")[0], "{");
});
