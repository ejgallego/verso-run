// Exercise a Manual host that imports the Manual extension and RPC without the standalone
// panel. Only the LSP buffer changes. The on-disk Cast fixture stays untouched.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { packageDir, root } from "../scripts/cast-build.mjs";

const require = createRequire(resolve(packageDir("lean_vir"), "package.json"));
const { createMessageConnection, StreamMessageReader, StreamMessageWriter } = require("vscode-jsonrpc/node.js");
const uri = pathToFileURL(resolve(root, "tests/cast/CastEditorFixture.lean")).href;
const source = `module
public import VersoLeanRun.Manual
public meta import VersoLeanRun.Cast.Server
set_option compiler.postponeCompile false
open Verso Genre Manual VersoLeanRun
#doc (Manual) "Embedded Run" =>
\`\`\`leanRun (entry := greet) (input := "Ada")
public def greet (name : String) : String := "Hello, " ++ name
\`\`\`
`;
const server = spawn("lake", ["serve", "--", "-DstderrAsMessages=false"], {
  cwd: root, stdio: ["pipe", "pipe", "inherit"],
});
const rpc = createMessageConnection(new StreamMessageReader(server.stdout), new StreamMessageWriter(server.stdin));
rpc.onNotification(() => {});
server.on("error", () => rpc.dispose());
server.on("exit", () => rpc.dispose());
rpc.listen();
const deadline = setTimeout(() => server.kill("SIGKILL"), 120000);
const wait = version => rpc.sendRequest("textDocument/waitForDiagnostics", { uri, version });
try {
  await rpc.sendRequest("initialize", { processId: process.pid, rootUri: pathToFileURL(root).href,
    capabilities: { lean: { rpcWireFormat: "v1" } } });
  await rpc.sendNotification("initialized", {});
  await rpc.sendNotification("textDocument/didOpen", {
    textDocument: { uri, languageId: "lean", version: 1, text: source },
  });
  await wait(1);
  const { sessionId } = await rpc.sendRequest("$/lean/rpc/connect", { uri });
  const program = expectedVersion => rpc.sendRequest("$/lean/rpc/call", {
    textDocument: { uri }, position: { line: 0, character: 0 }, sessionId,
    method: "VersoLeanRun.Cast.Server.programAtVersion",
    params: { expectedVersion, document: "CastEditorFixture", declaration: "greet" },
  });
  const first = await program(1);
  assert.equal(first.uri, uri);
  assert.equal(first.version, 1);
  assert.equal(first.callable, "greet");
  assert.ok(first.packageBase64.length);
  await rpc.sendNotification("textDocument/didChange", {
    textDocument: { uri, version: 2 }, contentChanges: [{ text: source.replace("Hello", "Welcome") }],
  });
  await wait(2);
  await assert.rejects(program(1), error => error.code === -32801);
  const second = await program(2);
  assert.equal(second.version, 2);
  assert.notEqual(second.packageBase64, first.packageBase64);
  console.log("PASS embedded Run RPC rejects stale versions and compiles unsaved edits");
} finally {
  await rpc.sendRequest("shutdown").catch(() => {});
  await rpc.sendNotification("exit").catch(() => {});
  server.stdin.end();
  rpc.dispose();
  clearTimeout(deadline);
  setTimeout(() => server.kill("SIGKILL"), 3000).unref();
}
