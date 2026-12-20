/-
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
-/
module
public import VersoLeanRun.Model
public import VersoLeanRun.Contract
public import VersoLeanRun.ResultPresenter
public import Std.Data.TreeMap.Basic
public import Vir.Resources
public import VersoLeanRun.Views
import VersoLeanRun.PlaybackAssets
public section
open Vir.Resources
namespace VersoLeanRun

/-- Complete validated inventory, ready for a genre's output or asset planner. -/
structure Publication where
  files : Array File
  plan : Lean.Json

/-- Exact repeated runtime values need no separate hashing: publication validates
that retained value. A different representation is validated before being discarded.
Program payload validation belongs exclusively to VIR's forSite publication boundary. -/
def combineResources (resources additional : ResourceSet) : Except String ResourceSet := do
  let sameRuntime := resources.runtime.contentId == additional.runtime.contentId &&
    resources.runtime.descriptor == additional.runtime.descriptor &&
    (resources.runtime.files.qsort (·.path < ·.path)).map (fun f => (f.path, f.bytes)) ==
      (additional.runtime.files.qsort (·.path < ·.path)).map (fun f => (f.path, f.bytes))
  unless sameRuntime do
    additional.runtime.validate.mapError reprStr
  unless resources.runtime.contentId == additional.runtime.contentId do
    throw s!"RUNTIME_CONTENT_ID_CONFLICT: cannot combine resource sets with runtimes {resources.runtime.contentId} and {additional.runtime.contentId}"
  return { resources with programs := resources.programs ++ additional.programs }

private inductive ExportContractError where
  | missingPresenter (name : String)
  | invalidSignature (detail : String)

private def FormKind.expectedExportContract (form : FormKind)
    (presenters : Array ResultPresenter := #[]) : Except ExportContractError Lean.Json :=
  match form.presentation with
  | .custom name => do
    let some presenter := presenters.find? (·.resultType.name == name)
      | throw (.missingPresenter name)
    (presenter.resultType.expectedExport form.scalar).mapError .invalidSignature
  | _ => form.expectedBuiltInExport.mapError .invalidSignature

/-- Encode the admitted input/result pair through VIR, independently of the
program bundle. Structured results use the compiled payload layout. -/
def FormKind.expectedExport (form : FormKind)
    (presenters : Array ResultPresenter := #[]) : Except String Lean.Json :=
  (form.expectedExportContract presenters).mapError fun
    | .missingPresenter name => s!"No registered result presenter for type '{name}'"
    | .invalidSignature detail => detail

private structure RegisteredBinding where
  source : Experiment
  value : Lean.Json

private abbrev PublicationBindings :=
  Std.TreeMap String (Std.TreeMap String RegisteredBinding)

/-- One binding per document/entry, retaining the first registration for diagnostics.
Placement options remain on each form and do not participate in this identity. -/
private def registerBinding (bindings : PublicationBindings) (experiment : Experiment)
    (binding : Lean.Json) : Except String PublicationBindings := do
  let declarations := (bindings[experiment.program]?).getD {}
  if let some previous := declarations[experiment.declaration]? then
    let first := previous.source
    unless previous.value == binding && first.callable == experiment.callable do
      throw <| s!"{experiment.program}:{experiment.sourceLine}:{experiment.sourceColumn}: PUBLICATION_BINDING_CONFLICT: conflicting registration for {experiment.declaration} in document {experiment.program}. " ++
        s!"First at {first.program}:{first.sourceLine}:{first.sourceColumn} (producer {first.producerModule}, callable {first.callable}, binding {previous.value.compress}); " ++
        s!"incoming producer {experiment.producerModule}, callable {experiment.callable}, binding {binding.compress}. " ++
        "Repeated placements must use the same callable, pack, and expected signature."
    return bindings
  return bindings.insert experiment.program <|
    declarations.insert experiment.declaration { source := experiment, value := binding }

/-- Plan the supplied inventory without acquiring or replacing its runtime.
Resolve declarations and validate contracts before performing any output writes. -/
def preparePublication (rendered : Array Experiment) (resources : ResourceSet)
    (resourcePrefix : String := "lean-run/resources")
    (presenters : Array ResultPresenter := #[]) : Except String Publication := do
  let programs := resources.programs
  let live := rendered.any (·.form.isLive)
  -- Keep the caller's runtime. VIR validates the controller with every
  -- other program and preserves the order of the input inventory.
  let inventory := if live then { resources with programs := programs.push playbackProgram } else resources
  let site ← (inventory.forSite resourcePrefix).mapError reprStr
  -- Key by placement document and author entry, not by form instance. Keep the
  -- first source location for diagnostics; ordered maps give stable output.
  let mut bindings : PublicationBindings := {}
  for experiment in rendered do
    let provenance := s!"{experiment.program}:{experiment.sourceLine}:{experiment.sourceColumn}"
    let producer := experiment.producerModule
    -- forSite has already rejected distinct bundles with one logicalId.
    -- Preserve the original index-to-pack mapping for identical repetitions.
    let some i := programs.findIdx? (fun bundle => bundle.descriptor.logicalId == producer)
      | throw s!"{provenance}: no published program bundle for {experiment.declaration} (producer module {producer}). Add +Module:virResourcePack to the asset library needs, embed with include_vir_assets (modules := #[Module]), and supply its ResourceSet to VersoLeanRun.publish."
    let signature ← (experiment.form.expectedExportContract presenters).mapError fun
      | .missingPresenter name =>
        s!"{provenance}: no registered result presenter for {experiment.declaration} (result type '{name}'). Register a ResultPresenter for {name} in the publisher's presenters array."
      | .invalidSignature detail =>
        s!"{provenance}: invalid compiled VIR signature: {detail}"
    let binding := Lean.Json.mkObj [
      ("pack", .str site.programPacks[i]!),
      ("expectedExport", signature)]
    bindings ← registerBinding bindings experiment binding
  let programsJson := bindings.toList.map fun document =>
    (document.1, Lean.Json.mkObj <| document.2.toList.map fun entry => (entry.1, entry.2.value))
  let mut fields : List (String × Lean.Json) := [
    ("runtimeModule", .str site.runtimeModule),
    ("runtimeManifest", .str site.runtimeManifest),
    ("programs", Lean.Json.mkObj programsJson)]
  if live then
    let some pack := site.programPacks[programs.size]?
      | throw "Missing live playback program in site inventory"
    fields := ("playback", Lean.Json.mkObj [
      ("pack", .str pack),
      ("expectedExports", ← playbackExports)]) :: fields
  let mut files := site.files
  for (name, contents) in [("renderer.js", include_str "../../../web/renderer.js"),
      ("ui.js", include_str "../../../web/ui.js"),
      ("execution.js", include_str "../../../web/execution.js"),
      ("vendor/preact.js", include_str "../../../web/vendor/preact.js"),
      ("backend.js", include_str "../../../web/backend.js"),
      ("host.js", include_str "../../../web/host.js"),
      ("worker-core.js", include_str "../../../web/worker-core.js"),
      ("worker.js", include_str "../../../web/worker.js"),
      ("contract.js", include_str "../../../web/contract.js"),
      ("canvas-contract.js", include_str "../../../web/canvas-contract.js"),
      ("scene3d-contract.js", include_str "../../../web/scene3d-contract.js"),
      ("canvas.js", include_str "../../../web/canvas.js"),
      ("scene3d.js", include_str "../../../web/scene3d.js"),
      ("presenter.js", include_str "../../../web/presenter.js"),
      ("result.js", include_str "../../../web/result.js"),
      ("result-view.js", include_str "../../../web/result-view.js"),
      ("lifetime.js", include_str "../../../web/lifetime.js"),
      ("temporal.js", include_str "../../../web/temporal.js"),
      ("live.js", include_str "../../../web/live.js"),
      ("playback.js", include_str "../../../web/playback.js")] do
    files := files.push { path := "lean-run/" ++ name, bytes := contents.toUTF8 }
  let reserved := #["publication.json", "bootstrap.js", "console.css", "page.css", "slides.js", "slides.css"]
    |>.map (fun name => ({ path := "lean-run/" ++ name, bytes := ⟨#[]⟩ } : File))
  let usedCustom : Array String := rendered.filterMap (·.form.customResult?)
  let (inventory, registry) ← ResultPresenter.inventory presenters (files ++ reserved)
    (activeNames := some usedCustom)
  -- Genre adapters supply their reserved assets; they are not empty output files.
  files := inventory.filter fun file => !(reserved.any (·.path == file.path))
  if !usedCustom.isEmpty then fields := fields ++ [("resultPresenters", registry)]
  let plan := Lean.Json.mkObj fields
  files := files.push { path := "lean-run/publication.json", bytes := plan.compress.toUTF8 }
  return { files, plan }

/-- Write an already validated publication to the generator-selected site root. -/
def writePublication (output : System.FilePath) (publication : Publication) : IO Unit := do
  for file in publication.files do
    let path := output / file.path
    IO.FS.createDirAll (path.parent.getD output)
    IO.FS.writeBinFile path file.bytes

end VersoLeanRun
