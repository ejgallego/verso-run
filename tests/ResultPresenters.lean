import VersoLeanRun.Publication
import VersoLeanRun.Result
import LeanRunGate.Resources
import Lean.Elab.Command

open Lean VersoLeanRun Vir.Resources

namespace PresenterFixture
structure Packet where
  label : String
  bytes : ByteArray
instance : CustomResult Packet := ⟨⟩
def packetString (input : String) : Packet := ⟨input, ⟨#[]⟩⟩
def packetNat (input : Nat) : Packet := ⟨toString input, ⟨#[]⟩⟩
def packetBool (input : Bool) : Packet := ⟨toString input, ⟨#[]⟩⟩
def packetUInt64 (input : UInt64) : Packet := ⟨toString input, ⟨#[]⟩⟩

structure Secondary where
  count : Nat
instance : CustomResult Secondary := ⟨⟩

structure Unmarked where
  count : Nat
end PresenterFixture

private def result : ResultType := resultType% PresenterFixture.Packet
private def secondaryResult : ResultType := resultType% PresenterFixture.Secondary
private def file (path : String) (contents : String := "") : File := ⟨path, contents.toUTF8⟩
private def presenter : ResultPresenter := {
  resultType := result
  workerModule := some (file "lean-run/packet/normalize.js" "export function normalizeResult(v){return {result:v}}")
  rendererModule := file "lean-run/packet/render.js" "export function mount(){}"
}
private def rendererOnly : ResultPresenter := {
  resultType := secondaryResult
  rendererModule := file "lean-run/secondary/render.js" "export function mount(){}"
}

#eval show IO Unit from do
  unless result.name == "PresenterFixture.Packet" do throw <| IO.userError "Wrong type key"
  let (files, registry) ← IO.ofExcept <| ResultPresenter.inventory #[presenter] #[]
  unless files.size == 2 do throw <| IO.userError "Missing presenter assets"
  let entry ← IO.ofExcept <| registry.getObjVal? result.name
  discard <| IO.ofExcept <| entry.getObjValAs? String "workerModule"
  discard <| IO.ofExcept <| entry.getObjValAs? String "rendererModule"

  -- Optional workerModule: omits workerModule in publication.json and emits only renderer assets.
  let (roFiles, roRegistry) ← IO.ofExcept <| ResultPresenter.inventory #[rendererOnly] #[]
  unless roFiles.size == 1 do
    throw <| IO.userError s!"Expected 1 asset for renderer-only presenter, got {roFiles.size}"
  let roEntry ← IO.ofExcept <| roRegistry.getObjVal? secondaryResult.name
  discard <| IO.ofExcept <| roEntry.getObjValAs? String "rendererModule"
  match roEntry.getObjVal? "workerModule" with
  | .ok _ => throw <| IO.userError "Renderer-only presenter must omit workerModule"
  | .error _ => pure ()

  -- Identical (path, bytes) deduplicates within one presenter and across presenters.
  let shared := file "lean-run/packet/shared.js" "export const shared = 1;"
  let singleFile : ResultPresenter := {
    resultType := result
    workerModule := some shared
    rendererModule := shared
  }
  let (dedupSingle, _) ← IO.ofExcept <| ResultPresenter.inventory #[singleFile] #[]
  unless dedupSingle.size == 1 do
    throw <| IO.userError s!"Expected single-file presenter deduplication, got {dedupSingle.size}"
  let secondPresenter : ResultPresenter := {
    resultType := secondaryResult
    workerModule := some (file "lean-run/secondary/normalize.js" "export function normalizeResult(v){return {result:v}}")
    rendererModule := file "lean-run/secondary/render.js" "export function mount(){}"
    files := #[shared]
  }
  let (dedupShared, _) ← IO.ofExcept <| ResultPresenter.inventory
    #[{ presenter with files := #[shared] }, secondPresenter] #[]
  unless dedupShared.size == 5 do
    throw <| IO.userError s!"Expected shared helper deduplication (5 files), got {dedupShared.size}"

  let reject (message : String) (presenters : Array ResultPresenter) (existing : Array File := #[]) := do
    match ResultPresenter.inventory presenters existing with
    | .error error => unless (error.splitOn message).length > 1 do throw <| IO.userError error
    | .ok _ => throw <| IO.userError s!"Expected rejection: {message}"
  reject "Duplicate" #[presenter, presenter]
  for path in #["../escape", "lean-run/../escape", "lean-run//empty", "lean-run/a?x", "outside.js"] do
    reject "Unsafe" #[{ presenter with workerModule := some (file path) }]
    reject "Unsafe" #[{ rendererOnly with rendererModule := file path }]
  reject "Colliding" #[{ presenter with files := #[file "lean-run/packet/normalize.js" "different bytes"] }]
  for path in #["lean-run/PACKET/RENDER.js", "lean-run/packet", "lean-run/packet/render.js/child"] do
    reject "Colliding" #[{ presenter with files := #[file path] }]
  reject "Colliding" #[presenter] #[file "lean-run"]
  -- Stock/reserved collisions are rejected even when bytes are identical.
  for stock in #["lean-run/publication.json", "lean-run/renderer.js", "lean-run/slides.js"] do
    reject "Colliding" #[{ presenter with files := #[file stock] }] #[file stock]

  for input in #[InputKind.string .line, .string .multiline, .nat, .bool, .uint64] do
    let form : FormKind := ⟨input, .custom result.name⟩
    unless (← IO.ofExcept (fromJson? (toJson form) : Except String FormKind)) == form do
      throw <| IO.userError "Custom form round-trip failed"
    let contract ← IO.ofExcept <| form.expectedExport #[presenter]
    unless contract.effect == .pure do
      throw <| IO.userError s!"Expected a pure call for {repr input}"

  -- Publication checks: missing presenter, stock/reserved collisions, and referenced-only emission.
  let customExperiment : Experiment := {
    program := "PresenterFixture"
    declaration := "PresenterFixture.packetString"
    form := ⟨.string .line, .custom result.name⟩
    initialInput := ""
    collapsed := false
    sourceLine := 12
    sourceColumn := 1
    producerModule := "LeanRunGate.Chapter"
    callable := "PresenterFixture.packetString"
  }
  match preparePublication #[customExperiment] LeanRunGate.resources with
  | .ok _ => throw <| IO.userError "Expected preparePublication to reject missing presenter"
  | .error error =>
    unless (error.splitOn "no registered result presenter").length > 1 do
      throw <| IO.userError s!"Unexpected missing presenter error: {error}"
    if (error.splitOn "invalid compiled VIR signature").length > 1 then
      throw <| IO.userError s!"Missing presenter should not report invalid VIR signature: {error}"
  let published ← IO.ofExcept <| preparePublication #[customExperiment]
    LeanRunGate.resources (presenters := #[presenter, secondPresenter])
  let reg ← IO.ofExcept <| published.plan.getObjVal? "resultPresenters"
  discard <| IO.ofExcept <| reg.getObjVal? result.name
  match reg.getObjVal? secondaryResult.name with
  | .ok _ => throw <| IO.userError "Unused presenter should not be emitted in resultPresenters"
  | .error _ => pure ()
  unless published.files.any (·.path == "lean-run/packet/normalize.js") do
    throw <| IO.userError "Referenced presenter asset missing from publication files"
  if published.files.any (·.path == "lean-run/secondary/normalize.js") then
    throw <| IO.userError "Unused presenter asset should not be emitted in publication files"
  -- Invalid unused presenter is still rejected upfront in the single validation pass.
  match preparePublication #[customExperiment] LeanRunGate.resources
      (presenters := #[presenter, { secondPresenter with files := #[file "outside.js"] }]) with
  | .ok _ => throw <| IO.userError "Expected upfront rejection of invalid unused presenter"
  | .error error =>
    unless (error.splitOn "Unsafe").length > 1 do
      throw <| IO.userError s!"Unexpected upfront validation error: {error}"
  for stock in #["lean-run/publication.json", "lean-run/renderer.js", "lean-run/slides.js"] do
    match preparePublication #[] LeanRunGate.resources
        (presenters := #[{ presenter with files := #[file stock] }]) with
    | .ok _ => throw <| IO.userError s!"Expected collision with reserved/stock path {stock}"
    | .error error =>
      unless (error.splitOn "Colliding").length > 1 do
        throw <| IO.userError s!"Unexpected collision error for {stock}: {error}"
  IO.println "PASS typed presenter contracts, optional workerModule, inventory, publication filtering and metadata"

run_cmd Lean.Elab.Command.liftTermElabM do
  for (name, input) in #[
      (``PresenterFixture.packetString, InputKind.string .line),
      (``PresenterFixture.packetNat, InputKind.nat),
      (``PresenterFixture.packetBool, InputKind.bool),
      (``PresenterFixture.packetUInt64, InputKind.uint64)] do
    let info ← getConstInfo name
    let .ok signature ← Vir.Interface.analyzeExportInterface info.type
      | throwError "Cannot classify fixture {name}"
    let form : FormKind := ⟨input, .custom result.name⟩
    let .ok published := form.expectedExport #[presenter]
      | throwError "Invalid publication contract for {name}"
    unless published.matches signature do
      throwError "Publisher contract differs from actual call for {name}"
    let .structure type label layout := signature.result
      | throwError "Expected the Packet structure for {name}"
    let fields := layout.fields.map fun field =>
      if field.name == "label" then { field with type := .nat } else field
    let changed := Vir.Interface.InterfaceType.structure type label { layout with fields }
    if published.matches { signature with result := changed } then
      throwError "Accepted changed Packet.label type for {name}"
    if published.matches { signature with effect := .runtime } then
      throwError "Accepted an effectful custom result for {name}"

-- Negative compile-time guards on resultType%.
run_cmd Lean.Elab.Command.liftTermElabM do
  let checkReject (label : String) (stx : Term) (needle : String) : Elab.Term.TermElabM Unit := do
    let failed ← try
      discard <| Elab.Term.withoutErrToSorry <| Elab.Term.elabTerm stx (some (mkConst ``ResultType))
      pure none
    catch e =>
      pure (some (← e.toMessageData.toString))
    match failed with
    | none => throwError "Expected resultType% to reject {label}"
    | some msg =>
      unless (msg.splitOn needle).length > 1 do
        throwError "Unexpected resultType% rejection for {label}: {msg}"
  checkReject "built-in scalar Nat" (← `(resultType% Nat)) "built-in Lean Run display"
  checkReject "built-in view Lean.Html" (← `(resultType% Lean.Html)) "built-in Lean Run display"
  checkReject "built-in view CanvasView" (← `(resultType% CanvasView)) "built-in Lean Run display"
  checkReject "built-in view Scene3DView" (← `(resultType% Scene3DView)) "built-in Lean Run display"
  checkReject "internal wire RenderedHtml" (← `(resultType% Preview.RenderedHtml)) "built-in Lean Run display"
  checkReject "unmarked struct" (← `(resultType% PresenterFixture.Unmarked)) "CustomResult instance"
  checkReject "parameterized type" (← `(resultType% Option)) "concrete, unparameterized"
