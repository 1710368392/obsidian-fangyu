import esbuild from "esbuild";

const watch = process.argv.includes("--watch");

const options = {
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", "child_process", "fs", "path", "os", "crypto"],
  format: "cjs",
  target: "es2018",
  logLevel: "info",
  sourcemap: false,
  treeShaking: true,
  outfile: "main.js",
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log("[fangyu] watching...");
} else {
  await esbuild.build(options);
  console.log("[fangyu] build done");
}
