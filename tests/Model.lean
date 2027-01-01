import VersoLeanRun.Publication
import Vir.Compiler.Interface.Classify.Signature
import Lean.Elab.Command

open Lean VersoLeanRun

-- This is the metadata boundary shared by all three native genre collectors.
#eval show IO Unit from do
  let mut wire := #[]
  for input in #[InputKind.string .line, .string .multiline, .nat, .bool, .uint64] do
    for presentation in #[PresentationKind.text, .html, .sequence, .automaton, .display .html, .display .canvas, .canvas, .scene3d] do
      let form : FormKind := { input, presentation }
      let decoded ← IO.ofExcept (fromJson? (toJson form) : Except String FormKind)
      unless decoded == form do throw <| IO.userError s!"form round-trip failed: {repr form}"
      let expected ← IO.ofExcept form.expectedExport
      wire := wire.push <| Json.mkObj [("form", toJson form), ("expectedExport", ← IO.ofExcept (Json.parse expected.toJson))]
  for json in #[
      Json.mkObj [
        ("input", Json.mkObj [("kind", .str "nat")]),
        ("presentation", Json.mkObj [("kind", .str "display")])],
      Json.mkObj [
        ("input", Json.mkObj [("kind", .str "nat")]),
        ("presentation", Json.mkObj [("kind", .str "display"), ("frame", .str "scene3d")])],
      Json.str "string",
      Json.str "natHtml",
      Json.str "multilineString",
      Json.str "natSvg",
      Json.str "multilineBool",
      Json.mkObj [("input", .str "nat"), ("presenter", .str "Foo.Bar")],
      Json.mkObj [("nat", Json.mkObj [("multiline", Json.bool true)])],
      Json.mkObj [
        ("input", Json.mkObj [("kind", .str "nat"), ("multiline", .bool true)]),
        ("presentation", Json.mkObj [("kind", .str "text")])],
      Json.mkObj [
        ("input", Json.mkObj [("kind", .str "string")]),
        ("presentation", Json.mkObj [("kind", .str "text")])],
      Json.mkObj [
        ("input", Json.mkObj [("kind", .str "nat")]),
        ("presentation", Json.mkObj [("kind", .str "custom"), ("resultType", .str "")])],
      Json.mkObj [
        ("input", Json.mkObj [("kind", .str "nat")]),
        ("presentation", Json.mkObj [("kind", .str "html"), ("resultType", .str "Foo.Bar")])],
      Json.mkObj [
        ("input", Json.mkObj [("kind", .str "nat")]),
        ("presentation", Json.mkObj [("kind", .str "text")]),
        ("extra", .bool true)],
      Json.mkObj [
        ("input", Json.mkObj [("kind", .str "nat")]),
        ("presentation", Json.mkObj [("kind", .str "custom"), ("resultType", .str "Foo"), ("extra", .bool true)])]] do
    match (fromJson? json : Except String FormKind) with
    | .error _ => pure ()
    | .ok form => throw <| IO.userError s!"unsupported combination decoded as {repr form}"
  let stale := Json.mkObj [("program", .str "Test"), ("declaration", .str "Test.echo"),
    ("shape", .str "string"), ("output", .str "html"), ("multiline", .bool false),
    ("initialInput", .str ""), ("collapsed", .bool false), ("signature", .str "{}"),
    ("sourceLine", toJson (1 : Nat)), ("sourceColumn", toJson (0 : Nat)),
    ("producerModule", .str "Test"), ("callable", .str "Test.echo")]
  match (fromJson? stale : Except String Experiment) with
  | .error _ => pure ()
  | .ok _ => throw <| IO.userError "obsolete metadata without a typed form decoded"
  IO.println s!"FORM_WIRE {Json.compress (toJson wire)}"
  IO.println "typed form round-trips and unsupported metadata rejection passed"

namespace ContractFixtures
def text (input : String) : String := input
def natural (input : Nat) : Nat := input
def boolean (input : Bool) : Bool := input
def unsigned (input : UInt64) : UInt64 := input
def html (input : String) : Preview.RenderedHtml := Preview.renderHtml (.text input)
def naturalHtml (input : Nat) : Preview.RenderedHtml := Preview.renderHtml (.text (toString input))
def sequence (input : String) : Preview.RenderedSequence :=
  Preview.renderSequence { initial := { label := input, content := .empty } }
def booleanHtml (input : Bool) : Preview.RenderedHtml := Preview.renderHtml (.text (toString input))
def unsignedHtml (input : UInt64) : Preview.RenderedHtml := Preview.renderHtml (.text (toString input))
def naturalSequence (input : Nat) : Preview.RenderedSequence :=
  Preview.renderSequence (SequenceView.error (toString input))
def booleanSequence (input : Bool) : Preview.RenderedSequence :=
  Preview.renderSequence (SequenceView.error (toString input))
def unsignedSequence (input : UInt64) : Preview.RenderedSequence :=
  Preview.renderSequence (SequenceView.error (toString input))
def live (input : String) : Preview.RenderedAutomatonView :=
  Preview.renderAutomaton (AutomatonView.error input)
def naturalLive (input : Nat) : Preview.RenderedAutomatonView := live (toString input)
def booleanLive (input : Bool) : Preview.RenderedAutomatonView := live (toString input)
def unsignedLive (input : UInt64) : Preview.RenderedAutomatonView := live (toString input)
def display (input : String) : Lean.Vir.RuntimeM (DisplayView String) :=
  let model : Display Nat Nat Lean.Html := {
    initial := 0, update := fun _ n => n, next := fun _ => .idle
    observe := fun n => { label := input, content := Lean.Html.text (toString n) } }
  Preview.renderDisplay (model.slider { label := input, max := 10, value := 5 } id)
def naturalDisplay (input : Nat) : Lean.Vir.RuntimeM (DisplayView String) := display (toString input)
def booleanDisplay (input : Bool) : Lean.Vir.RuntimeM (DisplayView String) := display (toString input)
def unsignedDisplay (input : UInt64) : Lean.Vir.RuntimeM (DisplayView String) := display (toString input)
def canvas (input : String) : CanvasView := CanvasView.ofCommands 64 64 #[.clear .white] input
def canvasDisplay (input : String) : Lean.Vir.RuntimeM (DisplayView CanvasView) :=
  let model : Display Nat Nat CanvasView := {
    initial := 0, update := fun _ n => n, next := fun _ => .idle
    observe := fun n => { label := toString n, content := canvas input } }
  model.slider { label := input, max := 10, value := 5 } id
def natCanvasDisplay (n : Nat) := canvasDisplay (toString n)
def boolCanvasDisplay (b : Bool) := canvasDisplay (toString b)
def uintCanvasDisplay (n : UInt64) := canvasDisplay (toString n)
def naturalCanvas (input : Nat) : CanvasView := canvas (toString input)
def booleanCanvas (input : Bool) : CanvasView := canvas (toString input)
def unsignedCanvas (input : UInt64) : CanvasView := canvas (toString input)
def scene3d (input : String) : Scene3DView :=
  { width := 128, height := 128, meshes := #[Mesh3D.box 0 0 0 1 1 1], caption := input }
def naturalScene3d (input : Nat) : Scene3DView := scene3d (toString input)
def booleanScene3d (input : Bool) : Scene3DView := scene3d (toString input)
def unsignedScene3d (input : UInt64) : Scene3DView := scene3d (toString input)
end ContractFixtures

-- Every admitted input/presentation pair matches independent compiler classification.
run_cmd Lean.Elab.Command.liftTermElabM do
  let cases : Array (Name × FormKind) := #[
    (`ContractFixtures.text, ⟨.string .line, .text⟩),
    (`ContractFixtures.text, ⟨.string .multiline, .text⟩),
    (`ContractFixtures.html, ⟨.string .line, .html⟩),
    (`ContractFixtures.html, ⟨.string .multiline, .html⟩),
    (`ContractFixtures.sequence, ⟨.string .line, .sequence⟩),
    (`ContractFixtures.sequence, ⟨.string .multiline, .sequence⟩),
    (`ContractFixtures.natural, ⟨.nat, .text⟩),
    (`ContractFixtures.boolean, ⟨.bool, .text⟩),
    (`ContractFixtures.unsigned, ⟨.uint64, .text⟩),
    (`ContractFixtures.naturalHtml, ⟨.nat, .html⟩),
    (`ContractFixtures.booleanHtml, ⟨.bool, .html⟩),
    (`ContractFixtures.unsignedHtml, ⟨.uint64, .html⟩),
    (`ContractFixtures.naturalSequence, ⟨.nat, .sequence⟩),
    (`ContractFixtures.booleanSequence, ⟨.bool, .sequence⟩),
    (`ContractFixtures.unsignedSequence, ⟨.uint64, .sequence⟩),
    (`ContractFixtures.live, ⟨.string .line, .automaton⟩),
    (`ContractFixtures.live, ⟨.string .multiline, .automaton⟩),
    (`ContractFixtures.naturalLive, ⟨.nat, .automaton⟩),
    (`ContractFixtures.booleanLive, ⟨.bool, .automaton⟩),
    (`ContractFixtures.unsignedLive, ⟨.uint64, .automaton⟩),
    (`ContractFixtures.display, ⟨.string .line, .display .html⟩),
    (`ContractFixtures.display, ⟨.string .multiline, .display .html⟩),
    (`ContractFixtures.naturalDisplay, ⟨.nat, .display .html⟩),
    (`ContractFixtures.booleanDisplay, ⟨.bool, .display .html⟩),
    (`ContractFixtures.unsignedDisplay, ⟨.uint64, .display .html⟩),
    (`ContractFixtures.canvasDisplay, ⟨.string .line, .display .canvas⟩),
    (`ContractFixtures.canvasDisplay, ⟨.string .multiline, .display .canvas⟩),
    (`ContractFixtures.natCanvasDisplay, ⟨.nat, .display .canvas⟩),
    (`ContractFixtures.boolCanvasDisplay, ⟨.bool, .display .canvas⟩),
    (`ContractFixtures.uintCanvasDisplay, ⟨.uint64, .display .canvas⟩),
    (`ContractFixtures.canvas, ⟨.string .line, .canvas⟩),
    (`ContractFixtures.canvas, ⟨.string .multiline, .canvas⟩),
    (`ContractFixtures.naturalCanvas, ⟨.nat, .canvas⟩),
    (`ContractFixtures.booleanCanvas, ⟨.bool, .canvas⟩),
    (`ContractFixtures.unsignedCanvas, ⟨.uint64, .canvas⟩),
    (`ContractFixtures.scene3d, ⟨.string .line, .scene3d⟩),
    (`ContractFixtures.scene3d, ⟨.string .multiline, .scene3d⟩),
    (`ContractFixtures.naturalScene3d, ⟨.nat, .scene3d⟩),
    (`ContractFixtures.booleanScene3d, ⟨.bool, .scene3d⟩),
    (`ContractFixtures.unsignedScene3d, ⟨.uint64, .scene3d⟩)]
  for (name, form) in cases do
    let info ← Lean.getConstInfo name
    let .ok signature ← Vir.Interface.analyzeExportInterface info.type
      | throwError "classification failed for {name}"
    let .ok expected := form.expectedExport
      | throwError "invalid form expectation for {name}"
    unless expected.matches signature do
      throwError "form expectation differs from VIR classification for {name}"
    let renamed := signature.args.map fun a => { a with name := "renamed" }
    unless expected.matches { signature with args := renamed } do
      throwError "argument labels changed the contract for {name}"
    let other (t : Vir.Interface.InterfaceType) : Vir.Interface.InterfaceType :=
      if t == .bool then .nat else .bool
    let args := signature.args.map fun a => { a with type := other a.type }
    let effect := if signature.effect == .pure then Vir.Interface.InterfaceEffect.runtime else .pure
    for bad in #[{ signature with args := #[] }, { signature with args },
        { signature with result := other signature.result }, { signature with effect }] do
      if expected.matches bad then throwError "accepted mismatched signature for {name}"
