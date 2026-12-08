import VersoLeanRun.Publication
import VersoLeanRun.Result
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
end PresenterFixture

private def result : ResultType := resultType% PresenterFixture.Packet
private def secondaryResult : ResultType := resultType% PresenterFixture.Secondary
private def file (path : String) (contents : String := "") : File := ⟨path, contents.toUTF8⟩
private def presenter : ResultPresenter := {
  resultType := result
  workerModule := file "lean-run/packet/normalize.js" "export function normalizeResult(v){return {result:v}}"
  rendererModule := file "lean-run/packet/render.js" "export function mount(){}"
}

#eval show IO Unit from do
  unless result.name == "PresenterFixture.Packet" do throw <| IO.userError "Wrong type key"
  for scalar in #[ScalarKind.string, .nat, .bool, .uint64] do
    let contract ← IO.ofExcept <| result.expectedExport scalar
    unless (← IO.ofExcept <| contract.getObjValAs? String "effect") == "pure" do
      throw <| IO.userError s!"Expected a pure call for {repr scalar}"
  let (files, registry) ← IO.ofExcept <| ResultPresenter.inventory #[presenter] #[]
  unless files.size == 2 do throw <| IO.userError "Missing presenter assets"
  discard <| IO.ofExcept <| registry.getObjVal? result.name

  -- Identical (path, bytes) deduplicates within one presenter and across presenters.
  let shared := file "lean-run/packet/shared.js" "export const shared = 1;"
  let singleFile : ResultPresenter := {
    resultType := result
    workerModule := shared
    rendererModule := shared
  }
  let (dedupSingle, _) ← IO.ofExcept <| ResultPresenter.inventory #[singleFile] #[]
  unless dedupSingle.size == 1 do
    throw <| IO.userError s!"Expected single-file presenter deduplication, got {dedupSingle.size}"
  let secondPresenter : ResultPresenter := {
    resultType := secondaryResult
    workerModule := file "lean-run/secondary/normalize.js" "export function normalizeResult(v){return {result:v}}"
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
    reject "Unsafe" #[{ presenter with workerModule := file path }]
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
    discard <| IO.ofExcept <| form.expectedExport #[presenter]

  -- Publication checks: missing presenter, stock/reserved collisions, and referenced-only emission.
  let customExperiment : Experiment := {
    program := "PresenterFixture"
    declaration := "PresenterFixture.packetString"
    form := ⟨.string .line, .custom result.name⟩
    initialInput := ""
    collapsed := false
    sourceLine := 12
    sourceColumn := 1
    producerModule := "VersoLeanRunPresenter"
    callable := "PresenterFixture.packetString"
  }
  match preparePublication #[customExperiment] VersoLeanRunPresenterResources.resources with
  | .ok _ => throw <| IO.userError "Expected preparePublication to reject missing presenter"
  | .error error =>
    unless (error.splitOn "no registered result presenter").length > 1 do
      throw <| IO.userError s!"Unexpected missing presenter error: {error}"
    if (error.splitOn "invalid compiled VIR signature").length > 1 then
      throw <| IO.userError s!"Missing presenter should not report invalid VIR signature: {error}"
  let published ← IO.ofExcept <| preparePublication #[customExperiment]
    VersoLeanRunPresenterResources.resources (presenters := #[presenter, secondPresenter])
  let reg ← IO.ofExcept <| published.plan.getObjVal? "resultPresenters"
  discard <| IO.ofExcept <| reg.getObjVal? result.name
  match reg.getObjVal? secondaryResult.name with
  | .ok _ => throw <| IO.userError "Unused presenter should not be emitted in resultPresenters"
  | .error _ => pure ()
  unless published.files.any (·.path == presenter.workerModule.path) do
    throw <| IO.userError "Referenced presenter asset missing from publication files"
  if published.files.any (·.path == secondPresenter.workerModule.path) then
    throw <| IO.userError "Unused presenter asset should not be emitted in publication files"
  for stock in #["lean-run/publication.json", "lean-run/renderer.js", "lean-run/slides.js"] do
    match preparePublication #[] VersoLeanRunPresenterResources.resources
        (presenters := #[{ presenter with files := #[file stock] }]) with
    | .ok _ => throw <| IO.userError s!"Expected collision with reserved/stock path {stock}"
    | .error error =>
      unless (error.splitOn "Colliding").length > 1 do
        throw <| IO.userError s!"Unexpected collision error for {stock}: {error}"
  IO.println "PASS typed presenter contracts, inventory, publication filtering and metadata"

run_cmd Lean.Elab.Command.liftTermElabM do
  for (name, scalar) in #[
      (``PresenterFixture.packetString, ScalarKind.string),
      (``PresenterFixture.packetNat, ScalarKind.nat),
      (``PresenterFixture.packetBool, ScalarKind.bool),
      (``PresenterFixture.packetUInt64, ScalarKind.uint64)] do
    let info ← getConstInfo name
    let .ok signature ← Vir.Interface.analyzeExportInterface info.type
      | throwError "Cannot classify fixture {name}"
    let .ok classified := Json.parse signature.toExpectedSignatureJson
      | throwError "Invalid classifier JSON for {name}"
    let .ok published := result.expectedExport scalar
      | throwError "Invalid publication contract for {name}"
    unless classified == published do
      throwError "Publisher contract differs from actual call for {name}"
