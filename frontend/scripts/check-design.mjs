// Keeps the look plain and honest: fails the build on emoji, stray gradients, blur and sales words.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const DIRS = ["app", "components", "lib", "android/app/src/main/res"];
const EXT = /\.(tsx?|css|xml)$/;
const RULES = [
  ["emoji", /\p{Extended_Pictographic}/u],
  ["gradient", /gradient/i],
  ["glass or blur", /backdrop-|(?<!\.)\bblur(?:-\w+|\s*\()|filter:\s*blur/i], // ".blur()" on a DOM node is fine
  ["icon", /\b(?:Sparkles?|Wand2?|WandSparkles|MagicWand)\b/],
  ["banned word", /\b(?:seamless(?:ly)?|effortless(?:ly)?|revolutioni[sz]e\w*|unlock\w*|empower\w*|game-changing)\b/i],
  ["banned phrase", /powered by ai/i],
];

function* files(dir) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {
    return; // the Android folder does not exist before `cap add`
  }
  for (const name of names) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (EXT.test(name)) yield path;
  }
}

const problems = [];
for (const dir of DIRS) {
  for (const path of files(join(ROOT, dir))) {
    readFileSync(path, "utf8").split(/\r?\n/).forEach((line, i) => {
      const at = `${relative(ROOT, path)}:${i + 1}`;
      // The theme has soft fades on cards and the green button. They live in one file only.
      for (const [name, re] of RULES) if (re.test(line) && !(name === "gradient" && path.endsWith("globals.css"))) problems.push(`${at}  ${name}: ${line.trim().slice(0, 90)}`);
    });
  }
}
if (problems.length) {
  console.error(`Design check failed (${problems.length}):\n` + problems.join("\n"));
  process.exit(1);
}
console.log("Design check passed.");
