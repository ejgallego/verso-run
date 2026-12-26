// Native Cast emits the structured document and its UTF-8 byte count together.
// Derive both from the current fixture, including replies delayed across edits.
export function documentFields(text, entries = []) {
  return {
    document: JSON.parse(text),
    documentBytes: new TextEncoder().encode(text).byteLength,
    sourceMap: { entries },
  };
}
