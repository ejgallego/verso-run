// The experiment talks directly to VIR. The document form still takes one slider.
let session;
onmessage = async ({ data: target }) => {
  try {
    let output;
    if (!session) {
      const plan = await (await fetch("./plan.json")).json();
      const url = path => new URL(path, import.meta.url);
      const { createProgram } = await import(url(plan.runtimeModule));
      const program = await createProgram({
        runtimeManifestUrl: url(plan.runtimeManifest),
        programPackUrl: url(plan.programPack),
        expectedExports: plan.expectedExports,
      });
      session = program.call("Viewport.start", target);
      output = session.initial;
    } else {
      output = target === null ? session.advance() : session.dispatch(target);
    }
    const pixels = output.frame.content.pixels.value;
    postMessage(output, [pixels.buffer]);
  } catch (error) {
    postMessage({ error: String(error) });
  }
};
